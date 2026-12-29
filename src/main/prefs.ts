import { invalidateSendGlobals } from './agentChat/roomSendGlobals.ts'
// 主进程侧的偏好存储（userData/prefs.json）。
//
// 为什么不放渲染层的 localStorage：检查更新和使用统计都在**主进程启动时**就要
// 知道开关状态，而渲染层要等窗口加载完才能告诉主进程——那之前的事件全漏了。
// 所以这两个开关以主进程为准，渲染层通过 IPC 读写。
//
// 主题、提示音那些只影响界面的仍留在渲染层，不用搬过来。
import { guardedHandle } from './ipcGuard'
import { setChatCardsEnabledReader } from './chatCardPolicy.ts'
import { sanitizeLastModelChoice, type LastModelChoice } from '../shared/lastModelChoice.ts'
import { isLangPref, type LangPref } from '../shared/i18n/index.ts'
import { isPerfTierSetting, type PerfTierSetting } from '../shared/perfTier.ts'
import { decideInitialLang, LEGACY_MARKERS, salvageLang } from './initialLang.ts'
import { keepBadCopy, readJsonFile, writeFileAtomic } from './atomicFile.ts'
import { verifyFlags } from './verifyBoot/verifyEnv.ts'
import {
  classifyInstall,
  FIRST_RUN_CHOICE_VERSION,
  isChatPermission,
  migrateFirstRunPrefs,
  ompApprovalFor,
  ompApprovalStricter,
  sanitizeChoices,
  type ChatPermission
} from '../shared/firstRunChoice.ts'
import { readOmpSetup, writeOmpSetup } from './agentChat/omp/store.ts'
import { safeApprovalMode } from './agentChat/omp/config.ts'
import {
  chatPermissionOf,
  effectiveSandbox,
  isSandboxLevel,
  sanitizePermissionValues,
  type OmpApproval,
  type PermissionValues,
  type SandboxLevel
} from '../shared/permissionTiers.ts'
import { app } from 'electron'
import { DEFAULT_LIMIT_PREFS, normalizeLimitPrefs, type LimitPrefs } from '../shared/autoContinueLimits.ts'
import { setAcpAgentSource } from './agentChat/acp/agentsFlag.ts'
import { ACP_AGENTS } from '../shared/acpAgents.ts'
import fs from 'fs'
import path from 'path'

export interface Prefs {
  /** 逃生口：第三方 ACP agent（声明表里已放出的那几家）默认就在名单里；手改 prefs.json 写成严格 false 才关（ACP 通用化 P2b 任务 2；读源在 `agentChat/acp/agentsFlag.ts`，由 registerPrefsHandlers 注册）。
   *  **只有文件里是严格 false 才带这个键**，别的（缺、true、"false"、0）一律当没有 = 开；没界面、不进 `prefs:set` 白名单、不进 preload 的
   *  `PrefsSnapshot`。没写过的人写回时不会多出这个键（偏好文件逐字节不变，`acpAgentsPrefs.test.mjs` 钉着）；老文件里的 true 写回时丢掉 */
  experimentalAcpAgents?: false
  /** 同一段对话中途换 agent（2026-12-21）：试验中，默认关，只认严格 true。换过的对话不受它限制，关了也能换回去 */
  experimentalAgentSwitch?: true
  /** 操作电脑（2026-12-21 起默认开，入口在输入框的「⋯」里）：只存 false = 关；真正的授权是每次亲手点 */
  experimentalDesktopControl?: false
  /** 全局征询卡开关（默认开）：关闭只禁止新的交互卡，不清已有卡，不改变审批 / 付费授权。 */
  chatCards: boolean
  /** 对话底部「它说还要继续做 · 继续 / 不用了」条（持续执行 P1，shared/continueHint.ts）。默认开；只出提示，不自动发任何东西 */
  continueHint: boolean
  /** 规范文件同级互通（2026-12-22，main/rulesSync）：同一项目的 CLAUDE.md ↔ AGENTS.md / 两家的总纲领。默认开 */
  rulesSyncProject: boolean
  rulesSyncGlobal: boolean
  /** 持续执行：自动继续的上限（设置页可调；每项有硬上下界，见 shared/autoContinueLimits.ts） */
  autoContinueLimits: LimitPrefs
  /** 启动后自动检查有没有新版本 */
  autoUpdateCheck: boolean
  telemetry: boolean
  /** 改进计划（2026-12-23）：统计带随机设备编号。**默认关**，只经 `setImprovement`（telemetry.ts）写：开关和编号文件一起变 */
  improvementPlan: boolean
  /** 改进计划问过没有：加入、不加入都算。问过就不再弹，只能在设置里改 */
  improvementAsked: boolean
  /** AI 对话的默认权限档（首启选择 ①，2026-10-11）：`guarded` = Codex 启动页默认「可改工作区」、
   *  原生 Harness 审批 `write`；`full` = 完全放开 + `yolo`。新安装默认 guarded，老用户迁移为 full（升级前的实际行为）。
   *  omp 那一半落在 omp-setup.json 的 approvalMode（它的唯一真相），这里只记档位。 */
  chatPermission: ChatPermission
  /** 新对话默认沙箱的细档（权限档位，2026-11-18，见 shared/permissionTiers.ts）。**可选：没存过 = 按 chatPermission 派生**，
   *  与加这个字段之前完全一致。存了就以它为准，chatPermission 同步成它的投影（只有完全放开是 full）——
   *  两者只经 `applyPermissionValues` 一起写；直接改 chatPermission（`prefs:set`）会清掉它、回到派生。
   *  回滚到旧版本时这个字段会被逐字段兜底丢掉 → 退回派生：「只读」变成「可改工作区」，不会掉到完全放开。 */
  defaultSandbox?: SandboxLevel
  /** 是否同意读取 Claude Code 额度（首启选择 ③）：读钥匙串里 Claude Code 的 OAuth 令牌、调 `/api/oauth/usage`。
   *  **未同意时 quotaApi 最底层直接返回，不读钥匙串、不发请求。** 新安装在首启页确认之前是 false
   *  （首启页预选开、点确认才变 true —— 开软件就会先拉一次额度，不能在用户看见界面前弹钥匙串框），老用户迁移为 true。 */
  quotaApiConsent: boolean
  /** 同意之后**放没放行**（2026-11-26，首启 A 期 F8；判定见 shared/firstRunChoice.ts 的 quotaMayRead）。
   *  **没有这个字段 = 放行**（老用户：被拒之前行为与加字段之前一字不差，升级不补写；一旦拒了授权框照样写下 false）；`false` = 扣住：新装首启确认时写下，
   *  或 macOS 钥匙串授权框被拒 / 120 秒没理（holdQuota）—— 同意还在，只等用户点「额度」/「读取」（releaseQuota）才读。
   *  这样开软件、跑一轮对话都不会先弹系统框。 */
  quotaReleased?: boolean
  /** 做过哪一版首启选择（`FIRST_RUN_CHOICE_VERSION`）。缺省 = 从没选过 → 首启引导会弹选择页。 */
  firstRunChoiceVersion?: number
  /** 版本号是怎么来的：`user` = 在首启页亲自选的；`migrated` = 老用户升级时按旧行为迁移的；
   *  `damaged` = prefs.json 坏了、按收紧重建的（**不带版本号** → 会弹、预选也收紧；确认后变成 `user`） */
  firstRunChoiceSource?: 'user' | 'migrated' | 'damaged'
  /** 首启进度（2026-11-27，首启 C 期任务 6；设计稿 4.1）。**没有 = 老用户 / 验收实例 / 偏好坏了的老用户**：不建起步项目、不落地、不出引导。
   *  `started` = 新装第一次点「确认并继续」时写（`applyFirstRunChoices`，和版本号**同一次写盘**；确认前原来没有版本号、来源不是 damaged 才写）；
   *  `done` = 落地完成 / 「先进去看看」时经 `markFirstRunDone`（IPC `prefs:firstRunDone`）写。只认这两个字面值，别的当没有。
   *  **不进 `prefs:set` 白名单**：渲染层自己写不了 `started`。可选字段、不给默认值（缺省就是「老用户」口径） */
  firstRunFlow?: 'started' | 'done'
  /** **只在内存里、永不落盘**：这次运行写不了 prefs.json —— 盘上那份读不到（没权限 / 被占着），或坏了却没能复制留底。
   *  这时设置照样在内存里生效，但一个字都不写（写了就把那份原文盖掉）。首启页据此换一句正文；
   *  `prefs:firstRunChoose` 没写成（这一条，或磁盘满）时返回值也带它，界面说一声「没能存盘」 */
  prefsUnsaved?: true
  /** **只在内存里、永不落盘**，和 prefsUnsaved 同时在加载时定：为什么这次运行写不了。`unreadable` = 读不到（没权限 / 被占着）；
   *  `noCopy` = 读出来是坏的、却没能复制留底（多半磁盘满了或目录不能写）。首启页据此选正文，原因不能说错 */
  prefsUnsavedWhy?: 'unreadable' | 'noCopy'
  /** 关窗前「还有已启用的定时任务」那条提示：勾了「不再提示」就写 true。**未设置 = 提示**（可选字段，不给默认值） */
  scheduleCloseHintOff?: boolean
  /** 快照后怎么处理标记。**未设置 = 每次都问** —— 所以是可选字段，不给默认值 */
  clearShapesAfterSnapshot?: 'keep' | 'clear'
  /** 插入文件选择器的「最近」是否只看文档文件 */
  recentDocsOnly: boolean
  /** 灵动岛被收成「摄像头左边一颗呼吸的圆点」。
   *  放主进程而不是渲染层：岛的窗口位置在主进程算，**开窗那一刻就得知道**
   *  该摆在屏幕中线还是刘海左侧 —— 等渲染层加载完再告诉主进程，
   *  中间那一帧会先在中间闪一下整条岛再跳过去。 */
  islandMini: boolean
  /** 要不要有灵动岛。**关掉之后那扇窗口根本不建** ——
   *  不是「建了但隐藏」，那样它照样占着一个 BrowserWindow 和一份渲染进程。 */
  island: boolean
  /** 防抢焦点（macOS，2026-11-24 前叫「专注模式」）：被后台进程抢走前台时自动抢回，见 focusGuard.ts。默认关 */
  focusGuard: boolean
  /** 启动动画（2026-12-23，main/startupIntro）：完全退出后重新打开时播一次。放主进程：建窗口那一刻就要知道播不播。默认开 */
  startupIntro: boolean
  /** 专注模式（2026-11-24，状态面板底栏开关）：开着 → 已完成 + 待审批收进那一摞，新提醒不响不弹（待审批超过 5 分钟提醒一次）。
   *  和 focusGuard（防抢焦点）是两件事。放主进程：团队 / 云端完成的系统通知在主进程发，要读它。默认关 */
  focusMode: boolean
  /** 用户改过的快捷键：`{ [快捷键 id]: 组合串 }`。**只存改过的那几条** ——
   *  全量存下来的话，以后改了默认值，用户那份还压着旧的，而他并不知道自己「改过」。
   *  id 与组合串的含义见 src/shared/shortcuts.ts。 */
  shortcutOverrides?: Record<string, string>
  /** 界面语言：跟随系统 / 中文 / English（2026-09-29 英文适配 P0）。
   *  放主进程：应用菜单在主进程建，**启动那一刻就要知道**用哪种语言。 */
  lang: LangPref
  /** 本机档位（2026-10-19，见 shared/perfTier.ts）：auto = 按硬件 + 最近启动 / 内存紧张自动定；手动选的优先。
   *  **只经 `setPerfTierPref` 写**（`prefs:set` 与 `perf:setTier` 都转调它），这样档位变化一定会广播。 */
  perfTier: PerfTierSetting
  /** 每个 CLI 上一次明确选择的模型与档位；新对话继承，当前对话的目录降级不写入。 */
  lastModelChoice?: LastModelChoice
}

// telemetry / chatPermission / quotaApiConsent 的兜底是**收紧项**：正常情况下首次读取时
// migrateFirstRunPrefs 已经把这三项写进文件（新装写 FRESH_DEFAULTS、老用户写旧行为、坏文件写收紧项），兜底只在单个字段被手改坏时才用得上。
// 统计的新装默认虽然是开，这里仍兜成关：字段坏了就分不清用户是不是自己关过，宁可少一份统计，不替他重新打开。
const DEFAULTS: Prefs = {
  chatCards: true,
  continueHint: true,
  rulesSyncProject: true,
  rulesSyncGlobal: true,
  autoContinueLimits: DEFAULT_LIMIT_PREFS,
  autoUpdateCheck: true,
  telemetry: false,
  improvementPlan: false,
  improvementAsked: false,
  chatPermission: 'guarded',
  quotaApiConsent: false,
  recentDocsOnly: false,
  islandMini: false,
  island: true,
  focusGuard: false,
  startupIntro: true,
  focusMode: false,
  lang: 'system',
  perfTier: 'auto'
}

let cache: Prefs | null = null

/** 这次运行不许写 prefs.json（2026-11-25，首启 0 期 S1）：盘上那份读不到（没权限 / 被占着），或者坏了却没能复制留底 ——
 *  写了就把它（可能其实是好的，或是唯一一份原文）盖掉。只在 getPrefs 第一次读盘时定，之后整次运行不变：
 *  设置照样在内存里生效，非严格写返回 false，严格写（征询卡开关）抛错。下次启动重新读、重新判。 */
let diskBlocked = false

const file = (): string => path.join(app.getPath('userData'), 'prefs.json')
const isPrefsObject = (v: unknown): v is Partial<Prefs> => !!v && typeof v === 'object' && !Array.isArray(v)

export function getPrefs(): Prefs {
  if (cache) return cache
  const userData = app.getPath('userData')
  // 读盘说得出是怎么坏的（atomicFile.readJsonFile：absent / ok / bad；半截隔 60ms 再试两次，被占着递增退避约 1 秒；开头的 BOM 照常认）。
  const read = readJsonFile(file(), isPrefsObject)
  // 坏了（写到一半 / 不是对象 / 读不到）：内容一个字都不信（raw 当空的，三项由 damaged 补成收紧），只从剩下的文字里救语言。
  // 先**复制**一份 `prefs.json.bad-<毫秒>` 留底，再写收紧的新内容；读不到（没有文字）或底没留住 → 这次运行不写盘。
  let raw: Partial<Prefs> | null = read.state === 'ok' ? read.value : read.state === 'bad' ? {} : null
  let salvaged: LangPref | null = null
  let copy: string | null = null
  /** 这次运行为什么不许写盘；null = 可以写 */
  let unsavedWhy: NonNullable<Prefs['prefsUnsavedWhy']> | null = null
  if (read.state === 'bad') {
    const readable = read.why !== 'unreadable' && read.text !== null
    copy = readable ? keepBadCopy(file()) : null
    unsavedWhy = !readable ? 'unreadable' : copy === null ? 'noCopy' : null
    diskBlocked = unsavedWhy !== null
    salvaged = salvageLang(read.text)
  }
  // 首启选择的一次性迁移（判定在 shared/firstRunChoice.ts，有单测）。
  // **必须在任何写盘之前判**：下面 firstLang 会排一次写盘，写完 prefs.json 就存在了，
  // 再判就会把全新安装误认成老用户。迁移结果当场写盘，下次启动就不再判。
  // 验收环境变量只对没打包的实例生效；正式包一个都不认（verifyEnv.ts）
  const flags = verifyFlags(process.env, app.isPackaged)
  const kind = classifyInstall({
    prefsFile: read.state,
    legacyMarkers: LEGACY_MARKERS.some((f) => fs.existsSync(path.join(userData, f))),
    verifyInstance: flags.instance,
    verifyFirstRun: flags.firstRun
  })
  // 日志按判出来的类型说实话：普通验收实例（没带 EAS_VERIFY_FIRST_RUN）照旧把坏文件按老用户读，不是「按收紧启动」
  if (read.state === 'bad') {
    console.error(
      `[prefs] prefs.json ${read.why === 'unreadable' ? '读不到' : `读不懂（${read.why}）`}，` +
        (kind === 'damaged' ? '按收紧的设置启动' : '验收实例：坏文件按老用户读') +
        '；' +
        (copy ? `原文已复制留底 ${copy}` : unsavedWhy === 'noCopy' ? '没能留底，这次运行不写盘' : '这次运行不写盘')
    )
  }
  const patch = migrateFirstRunPrefs(raw as Record<string, unknown> | null, kind)
  if (patch) raw = { ...(raw ?? {}), ...(patch as Partial<Prefs>) }
  const r = raw ?? {}
  // 逐字段兜底：文件里缺字段、或被人手改成别的类型，都退回默认值而不是让 undefined 到处跑。
  // **Prefs 接口里加了要落盘的字段，这里必须同时加一行** —— 漏了就是「这次写得进去、下次启动读丢、再写一次盘也抹掉」；
  // prefsRebuild.test.mjs 按接口源码逐键核对，漏了会红（只在内存的 prefsUnsaved* 除外）
  cache = {
    autoContinueLimits: normalizeLimitPrefs(r.autoContinueLimits),
    chatCards: typeof r.chatCards === 'boolean' ? r.chatCards : DEFAULTS.chatCards,
    continueHint: typeof r.continueHint === 'boolean' ? r.continueHint : DEFAULTS.continueHint,
    rulesSyncProject: typeof r.rulesSyncProject === 'boolean' ? r.rulesSyncProject : DEFAULTS.rulesSyncProject,
    rulesSyncGlobal: typeof r.rulesSyncGlobal === 'boolean' ? r.rulesSyncGlobal : DEFAULTS.rulesSyncGlobal,
    autoUpdateCheck: typeof r.autoUpdateCheck === 'boolean' ? r.autoUpdateCheck : DEFAULTS.autoUpdateCheck,
    island: typeof r.island === 'boolean' ? r.island : DEFAULTS.island,
    focusMode: typeof r.focusMode === 'boolean' ? r.focusMode : DEFAULTS.focusMode,
    focusGuard: typeof r.focusGuard === 'boolean' ? r.focusGuard : DEFAULTS.focusGuard,
    startupIntro: typeof r.startupIntro === 'boolean' ? r.startupIntro : DEFAULTS.startupIntro,
    // 文件里的合法值 → 坏文件里救回来的 → 老规矩（老用户中文 / 新安装跟随系统，见 initialLang.ts）
    lang: isLangPref(r.lang) ? r.lang : salvaged ?? firstLang(),
    telemetry: typeof r.telemetry === 'boolean' ? r.telemetry : DEFAULTS.telemetry,
    improvementPlan: r.improvementPlan === true,
    improvementAsked: r.improvementAsked === true,
    chatPermission: isChatPermission(r.chatPermission) ? r.chatPermission : DEFAULTS.chatPermission,
    // 认不出就当没存过（回到按 chatPermission 派生），绝不猜成某一档
    defaultSandbox: isSandboxLevel(r.defaultSandbox) ? r.defaultSandbox : undefined,
    quotaApiConsent: typeof r.quotaApiConsent === 'boolean' ? r.quotaApiConsent : DEFAULTS.quotaApiConsent,
    // 认不出就当没有（= 放行，老用户口径）：只有真布尔算数
    quotaReleased: typeof r.quotaReleased === 'boolean' ? r.quotaReleased : undefined,
    firstRunChoiceVersion:
      typeof r.firstRunChoiceVersion === 'number' && Number.isInteger(r.firstRunChoiceVersion) && r.firstRunChoiceVersion >= 0
        ? r.firstRunChoiceVersion
        : undefined,
    firstRunChoiceSource:
      r.firstRunChoiceSource === 'user' || r.firstRunChoiceSource === 'migrated' || r.firstRunChoiceSource === 'damaged'
        ? r.firstRunChoiceSource
        : undefined,
    // 只认两个字面值；认不出 = 没有（老用户口径：不落地、不出引导），绝不猜成 started
    firstRunFlow: r.firstRunFlow === 'started' || r.firstRunFlow === 'done' ? r.firstRunFlow : undefined,
    islandMini: typeof r.islandMini === 'boolean' ? r.islandMini : DEFAULTS.islandMini,
    // 只认严格 false = 关；别的（缺、true、"false"、0）一律当没有 = 开（值是 undefined，写盘时 JSON 不带这个键）
    experimentalAcpAgents: r.experimentalAcpAgents === false ? false : undefined,
    experimentalAgentSwitch: r.experimentalAgentSwitch === true ? true : undefined,
    experimentalDesktopControl: r.experimentalDesktopControl === false ? false : undefined,
    // 只认真 true（勾了「不再提示」）；别的一律当没设置 = 照常提示。0.5.0 起这一项漏在重建外，重启就失效（发版前修复 T3 / D4）
    scheduleCloseHintOff: r.scheduleCloseHintOff === true ? true : undefined,
    // 盘上的也不信形状：和 prefs:set 写入时同一道清洗。同样是 0.5.0 起漏掉的一项（「记住上次的模型和强度」重启就忘）
    lastModelChoice: r.lastModelChoice && typeof r.lastModelChoice === 'object' && !Array.isArray(r.lastModelChoice) ? sanitizeLastModelChoice(r.lastModelChoice) : undefined,
    clearShapesAfterSnapshot:
      r.clearShapesAfterSnapshot === 'keep' || r.clearShapesAfterSnapshot === 'clear' ? r.clearShapesAfterSnapshot : undefined,
    recentDocsOnly: typeof r.recentDocsOnly === 'boolean' ? r.recentDocsOnly : DEFAULTS.recentDocsOnly,
    perfTier: isPerfTierSetting(r.perfTier) ? r.perfTier : DEFAULTS.perfTier,
    // 逐条挑：这文件用户和外部工具都能改，一条坏数据不该让整份改键失效。
    // 值限长是防呆 —— 组合串最长也就 'Alt+Shift+Mod+Backspace' 这个量级，
    // 塞进来一篇文章只会把设置界面撑坏。
    shortcutOverrides:
      r.shortcutOverrides && typeof r.shortcutOverrides === 'object' && !Array.isArray(r.shortcutOverrides)
        ? Object.fromEntries(
            Object.entries(r.shortcutOverrides as Record<string, unknown>).filter(
              ([k, v]) => typeof k === 'string' && k.length <= 64 && typeof v === 'string' && v.length <= 40
            ) as [string, string][]
          )
        : undefined,
    ...(unsavedWhy ? { prefsUnsaved: true as const, prefsUnsavedWhy: unsavedWhy } : {})
  }
  if (patch) {
    // 写不进去（这次运行不许写 / 磁盘满）时盘上仍是原来那份：下次启动照样读出「坏了」，还是 damaged，不会退回老用户
    writeFile(cache)
    // 新安装 / 偏好文件坏了：原生 Harness 的审批档也落成收紧项（写的是 omp-setup.json，不碰 prefs.json）。
    // omp-setup.json 里**已有**档位就不碰（那是用户自己调的）；老用户什么都不写 —— 他的 omp 缺省就是升级前的 yolo，行为不变。
    if (kind === 'fresh' || kind === 'damaged') applyOmpApproval('guarded', { onlyIfUnset: true })
  }
  return cache
}

/** 写盘：原子写（同目录临时文件 → fsync → rename），写到一半崩溃 / 断电，盘上要么是整份旧的、要么是整份新的。
 *  返回写成没有。这次运行不许写盘（`diskBlocked`）时一个字都不写：非严格写返回 false，严格写抛错。
 *  `prefsUnsaved` / `prefsUnsavedWhy` 只在内存里，永不落盘。 */
function writeFile(next: Prefs, strict = false): boolean {
  if (diskBlocked) {
    if (strict) throw new Error('prefs.json could not be read or backed up at startup; not writing it this run')
    return false
  }
  try {
    const onDisk: Partial<Prefs> = { ...next }
    delete onDisk.prefsUnsaved
    delete onDisk.prefsUnsavedWhy
    writeFileAtomic(file(), JSON.stringify(onDisk, null, 2))
    return true
  } catch (error) {
    if (strict) throw error
    // 写不进去也不该让界面卡住：这一轮的开关在内存里已经生效了
    return false
  }
}

/** omp 审批档写进 omp-setup.json 之后，当场重写一遍 omp 的受管配置（config.yml）—— 与 `omp:setApprovalMode` 同一动作。
 *  新起的 omp 进程启动前本来就会重写，这一下是给「改完不重启」的那一段补齐。由 omp/setup.ts 注册：
 *  prefs.ts 是最底层的偏好模块，不直接 import omp 的启动链（会把可执行文件校验等一并拉进来，沙箱单测也跑不起来）。 */
let onOmpApprovalWritten: (() => void) | null = null
export function onOmpApprovalWrite(fn: () => void): void {
  onOmpApprovalWritten = fn
}

/** 把权限档落到原生 Harness 的 approvalMode（它的唯一真相在 omp-setup.json）。失败安静吞掉。
 *  `onlyTighten`：只在比现在**严格更紧**时才写（always-ask < write < yolo，没写过按 omp 默认 yolo，见 ompApprovalStricter）——
 *  首启确认没写成 prefs.json 时用：盘上那份 prefs 下次可能又读得出来（比如原来是标准），这次选了放开就把 omp 写成 yolo，
 *  恢复后界面显示标准、TAVO harness 却比它松。 */
function applyOmpApproval(p: ChatPermission, o: { onlyIfUnset?: boolean; onlyTighten?: boolean } = {}): void {
  try {
    const userData = app.getPath('userData')
    const cur = readOmpSetup(userData)
    if (o.onlyIfUnset && cur.approvalMode !== undefined) return
    const mode = ompApprovalFor(p, cur.approvalMode)
    if (cur.approvalMode === mode) return
    if (o.onlyTighten && !ompApprovalStricter(mode, cur.approvalMode)) return
    writeOmpSetup(userData, { ...cur, approvalMode: mode })
    onOmpApprovalWritten?.()
  } catch {
    /* omp 档位写不进去不影响别的；设置页的 omp 那组会显示它实际的档位 */
  }
}

/** 写一个**用户亲手选定**的 omp 审批档（档位页用）。和 applyOmpApproval 的区别：那个是按权限档**派生**、
 *  要守「不往松里拧」；这里每项改动用户都在差异里看过并点了应用，写的就是他看见的那一档。 */
function writeOmpApproval(mode: OmpApproval): void {
  try {
    const userData = app.getPath('userData')
    const cur = readOmpSetup(userData)
    if (cur.approvalMode === mode) return
    writeOmpSetup(userData, { ...cur, approvalMode: mode })
    onOmpApprovalWritten?.()
  } catch {
    /* 同上：写不进去不影响别的，档位页重新读会显示实际档位 */
  }
}

/** 还没记过语言：按「老用户中文 / 新安装跟随系统」定一次并写盘（见 initialLang.ts） */
let langDecided = false
function firstLang(): LangPref {
  // 环境变量显式传：和上面 classifyInstall 认的是同一份口径（沙箱单测换了 process，默认参数会读到真进程的）；
  // 正式包传空对象——不认任何验收环境变量，语言只按老用户痕迹 / 系统语言定
  const lang = decideInitialLang(app.getPath('userData'), undefined, app.isPackaged ? {} : process.env)
  if (!langDecided) {
    langDecided = true
    // 写盘放到下一拍：此刻 cache 还没赋值，setPref 里的 getPrefs() 会重入
    queueMicrotask(() => setPref('lang', lang))
  }
  return lang
}

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]): Prefs {
  const next = { ...getPrefs(), [key]: value }
  // 征询卡开关：先确保落盘成功才切换内存；失败由设置页显示错误，不谎报已保存。
  if (key === 'chatCards') writeFile(next, true)
  cache = next
  if (key !== 'chatCards') writeFile(next)
  return next
}

/** 灵动岛开关变了 → 让 island.ts 立刻重算该不该有那扇窗口。
 *  **用回调不直接 import**：prefs 是最底层的模块，反过来依赖 island
 *  会绕成一个环（island.ts 顶上就 import 了 prefs）。 */
let onIslandPrefChanged: (() => void) | null = null
/** 专注模式开关变了 → 更新 open 替身的标记文件（回调注入，理由同上） */
let onDesktopPrefChanged: (() => void) | null = null
export function setOnDesktopPrefChanged(fn: () => void): void {
  onDesktopPrefChanged = fn
}
let onFocusGuardChanged: (() => void) | null = null
export function onFocusGuardPref(fn: () => void): void {
  onFocusGuardChanged = fn
}
/** 语言变了 → 重建菜单、通知所有窗口（回调注入，理由同上：避免 prefs 反向依赖） */
let onLangPrefChanged: (() => void) | null = null
export function onLangPref(fn: () => void): void {
  onLangPrefChanged = fn
}
export function onIslandPref(fn: () => void): void {
  onIslandPrefChanged = fn
}
/** 本机档位变了 → 档位服务重算并广播（回调注入，理由同上）。**档位只经这里写**：两个 IPC 入口都转调它 */
let onPerfTierChanged: (() => void) | null = null
export function onPerfTierPref(fn: () => void): void {
  onPerfTierChanged = fn
}
export function setPerfTierPref(value: unknown): Prefs {
  if (!isPerfTierSetting(value)) return getPrefs()
  if (getPrefs().perfTier === value) return getPrefs()
  const next = setPref('perfTier', value)
  onPerfTierChanged?.()
  return next
}
/** 额度读取同意变了 → quotaStore 撤回时清状态、同意时补拉一次（回调注入，理由同上） */
let onQuotaConsentChanged: ((on: boolean) => void) | null = null
export function onQuotaConsentPref(fn: (on: boolean) => void): void {
  onQuotaConsentChanged = fn
}

/** 主进程这边改了偏好、渲染层没有发起（holdQuota）时，把整份偏好推给所有窗口（index.ts 登记：发 'prefs:changed'）。
 *  回调注入，理由同上：prefs 是最底层模块，不直接碰 BrowserWindow */
const prefsPushed: ((p: Prefs) => void)[] = []
export function onPrefsPushed(fn: (p: Prefs) => void): void {
  prefsPushed.push(fn)
}
function pushPrefs(): void {
  const p = getPrefs()
  for (const fn of prefsPushed) {
    try {
      fn(p)
    } catch (e) {
      console.error('[prefs] onPrefsPushed 回调出错', e)
    }
  }
}

/** Each picker updates only its CLI. Never replace another window's choice with a stale map. */
export function rememberLastModelChoice(patch: unknown): Prefs {
  const prefs = getPrefs()
  const changed = Object.entries(sanitizeLastModelChoice(patch)).filter(([cli, choice]) => {
    const prev = prefs.lastModelChoice?.[cli]
    return prev?.model !== choice.model || prev?.effort !== choice.effort
  })
  if (!changed.length) return prefs
  const next = setPref('lastModelChoice', { ...prefs.lastModelChoice, ...Object.fromEntries(changed) })
  pushPrefs()
  return next
}

/** 用户点了「额度」/「读取」（IPC 'quota:release'）：放行（写 true）。
 *  · 原值不是 false（老用户没有这个字段 = 本来就放行 / 已经是 true）→ 什么都不做、不写盘
 *  · 原值 false 且已同意 → 当场补拉一次（复用「刚同意」那条：onQuotaConsentChanged(true)）
 *  · 没同意 → 只记放行，读不读仍由同意闸挡着
 *  这次运行不许写盘时只改内存（writeFile 自己挡）。 */
export function releaseQuota(): Prefs {
  const p = getPrefs()
  if (p.quotaReleased !== false) return p
  const next: Prefs = { ...p, quotaReleased: true }
  cache = next
  writeFile(next)
  if (next.quotaApiConsent) onQuotaConsentChanged?.(true)
  pushPrefs()
  return next
}

/** macOS 钥匙串授权框被拒 / 120 秒没理（quotaApi → quotaStore 回调）：扣回去（写 false），并把整份偏好推给渲染层 ——
 *  额度条当场变「已同意，还没读取」，不用重启、不用刷新；之后每轮对话都不会再弹框，直到他再点「读取」。 */
export function holdQuota(): void {
  const p = getPrefs()
  if (p.quotaReleased !== false) {
    const next: Prefs = { ...p, quotaReleased: false }
    cache = next
    writeFile(next)
  }
  pushPrefs()
}

/** 首启选择页的「确认」：三项 + 版本号**一次写盘**（不拆成三次 prefs:set —— 中途失败会留下半套）。
 *  没写成（这次运行不许写盘 / 磁盘满）时选择照样在内存里生效、照样放用户进去，返回值带 `prefsUnsaved: true`
 *  让界面说一声 —— 盘上还是原来那份（不再悄悄失效）。这时 omp-setup.json 只许往紧里写：
 *  「这次运行不写盘」管的是 prefs.json，omp 那一档却会留到下次，不能比盘上那份 prefs 松。 */
export function applyFirstRunChoices(v: unknown): Prefs {
  const c = sanitizeChoices(v)
  const prev = getPrefs()
  const prevConsent = prev.quotaApiConsent
  // 第一次做首启选择（原来没有版本号：新装 / 偏好文件坏了）→ 额度先扣住，等他点「额度」才读钥匙串（F8）。
  // 已有版本号再确认（选项集合升级重弹）不动它：老用户没有这个字段、确认后仍没有
  const firstTime = prev.firstRunChoiceVersion === undefined
  // 首启进度（C 期任务 6）：新装第一次确认 → started，和版本号同一次写盘。来源必须读**覆盖之前**那份 ——
  // 下面会把它改写成 'user'。偏好坏了（damaged）的是老用户：不知道他原来有没有项目，绝不当新用户落地。
  // 再确认（已有版本号）不动 firstRunFlow（展开 prev 原样带过去）
  const startFlow = firstTime && prev.firstRunChoiceSource !== 'damaged'
  const next: Prefs = {
    ...prev,
    chatPermission: c.chatPermission,
    // 首启页只给粗粒度的两档：用户在这里明确选了，就回到按它派生，别让以前存的细档压住这次选择
    defaultSandbox: undefined,
    telemetry: c.telemetry,
    quotaApiConsent: c.quotaApiConsent,
    ...(firstTime ? { quotaReleased: false } : {}),
    ...(startFlow ? { firstRunFlow: 'started' as const } : {}),
    firstRunChoiceVersion: FIRST_RUN_CHOICE_VERSION,
    firstRunChoiceSource: 'user'
  }
  cache = next
  const saved = writeFile(next)
  applyOmpApproval(c.chatPermission, saved ? {} : { onlyTighten: true })
  if (prevConsent !== c.quotaApiConsent) onQuotaConsentChanged?.(c.quotaApiConsent)
  // 写没写成盘都调：选择已经在内存里生效、用户已经进去了（任务 8 的统计会挂这里）
  for (const fn of firstRunChosen) {
    try {
      fn()
    } catch (e) {
      console.error('[prefs] onFirstRunChosen 回调出错（不影响别的回调与确认结果）', e)
    }
  }
  return saved ? next : { ...next, prefsUnsaved: true }
}

/** 首启走完（落地完成 / 「先进去看看」，IPC `prefs:firstRunDone`）：**只在当前是 `started` 时**写 `done` 并推给所有窗口；
 *  否则（老用户 / 验收实例没有这个字段、已经是 done）原样返回、不写盘、不推 —— 渲染层多调几次无害。
 *  这次运行不许写盘时只改内存（writeFile 自己挡），下次启动还是 started、按「重启怎么办」再判一次 */
export function markFirstRunDone(): Prefs {
  const p = getPrefs()
  if (p.firstRunFlow !== 'started') return p
  const next: Prefs = { ...p, firstRunFlow: 'done' }
  cache = next
  writeFile(next)
  pushPrefs()
  return next
}

const firstRunChosen: (() => void)[] = []
/** 首启选择确认之后要做的事，可登记多个；`applyFirstRunChoices` 写完（不论写没写成盘）逐个调，一个抛错不影响别的 */
export function onFirstRunChosen(fn: () => void): void {
  firstRunChosen.push(fn)
}

/** 档位页要显示的当前三项。omp 的审批档没写过 = `yolo`（omp 自己的默认，见 omp/store.ts），
 *  这里照 omp 实际会用的那一档报，不替它编一个更紧的值。 */
export function getPermissionValues(): PermissionValues {
  const p = getPrefs()
  let ompApproval: OmpApproval = 'yolo'
  try {
    ompApproval = safeApprovalMode(readOmpSetup(app.getPath('userData')).approvalMode)
  } catch {
    /* 读不到就是 omp 的默认 */
  }
  return { sandbox: effectiveSandbox(p), ompApproval, quota: p.quotaApiConsent }
}

/** 档位页的「应用」：三项**一次写盘**（同 applyFirstRunChoices，不拆成几次 prefs:set —— 中途失败会留下半套）。
 *  沙箱写 defaultSandbox 并把 chatPermission 同步成投影；omp 写用户看见的那一档（不套「不往松里拧」，理由见 permissionTiers.ts）。
 *  **付费授权口令、匿名统计都不在这里** —— 前者是独立硬闸，任何档位都不碰。 */
export function applyPermissionValues(v: unknown): { prefs: Prefs; values: PermissionValues } {
  const c = sanitizePermissionValues(v)
  const prevConsent = getPrefs().quotaApiConsent
  const next: Prefs = {
    ...getPrefs(),
    defaultSandbox: c.sandbox,
    chatPermission: chatPermissionOf(c.sandbox),
    quotaApiConsent: c.quota,
    // 从关到开 = 他在这里亲手打开了额度读取，同时放行（不再等点「额度」）
    ...(!prevConsent && c.quota ? { quotaReleased: true } : {})
  }
  cache = next
  writeFile(next)
  writeOmpApproval(c.ompApproval)
  if (prevConsent !== c.quota) onQuotaConsentChanged?.(c.quota)
  return { prefs: next, values: getPermissionValues() }
}

/** 改进计划表态：开关与「问过了」一次写盘 */
export function setImprovement(on: boolean): void {
  setPref('improvementPlan', on)
  setPref('improvementAsked', true)
}

export function markImprovementAsked(): void {
  setPref('improvementAsked', true)
}

export function registerPrefsHandlers(): void {
  setChatCardsEnabledReader(() => getPrefs().chatCards)
  // ACP agent 开关与声明来源：产品代码里只在这里注册一次（agentsFlag.test.ts 钉着）。开关不进下面 prefs:set 的白名单
  setAcpAgentSource({ enabled: () => getPrefs().experimentalAcpAgents !== false, decls: ACP_AGENTS })
  guardedHandle('prefs:get', () => getPrefs())
  guardedHandle('prefs:firstRunChoose', (_e, choices: unknown) => { invalidateSendGlobals(); return applyFirstRunChoices(choices) })
  // 首启走完：只许从 started 写到 done（不收参数；firstRunFlow 不进下面 prefs:set 的白名单）
  guardedHandle('prefs:firstRunDone', () => markFirstRunDone())
  guardedHandle('prefs:getPermissions', () => getPermissionValues())
  guardedHandle('prefs:applyPermissions', (_e, v: unknown) => { invalidateSendGlobals(); return applyPermissionValues(v) })
  // 点了「额度」/「读取」：放行额度读取（不收参数）
  guardedHandle('quota:release', () => releaseQuota())
  guardedHandle('prefs:set', (_e, key: keyof Prefs, value: unknown) => {
    // 用户偏好只认真布尔；不把 'false' / 1 压成 true。主进程读源立即生效，不重启任何会话。
    if (key === 'chatCards') return typeof value === 'boolean' ? setPref('chatCards', value) : getPrefs()
    if (
      key === 'autoUpdateCheck' ||
      key === 'continueHint' ||
      key === 'rulesSyncProject' ||
      key === 'rulesSyncGlobal' ||
      key === 'telemetry' ||
      key === 'recentDocsOnly' ||
      key === 'island' ||
      key === 'focusMode' ||
      key === 'startupIntro' ||
      key === 'focusGuard'
    ) {
      const next = setPref(key, !!value)
      // 灵动岛的开关要**当场生效**：不通知的话，关掉之后那扇窗口还挂在
      // 屏幕顶上，直到下一次有事件触发 reconcile —— 用户会以为开关是坏的
      if (key === 'island') onIslandPrefChanged?.()
      if (key === 'focusGuard') onFocusGuardChanged?.()
      return next
    }
    // 只认真布尔；开 = 整项去掉（同默认）
    if (key === 'experimentalDesktopControl') {
      if (typeof value !== 'boolean') return getPrefs()
      const next = setPref('experimentalDesktopControl', value ? undefined : false)
      onDesktopPrefChanged?.()
      return next
    }
    if (key === 'experimentalAgentSwitch') return typeof value === 'boolean' ? setPref('experimentalAgentSwitch', value || undefined) : getPrefs()
    if (key === 'autoContinueLimits') return setPref('autoContinueLimits', normalizeLimitPrefs(value))
    if (key === 'lang') {
      if (!isLangPref(value)) return getPrefs()
      const next = setPref('lang', value)
      onLangPrefChanged?.()
      return next
    }
    // 额度读取同意：只认真布尔（「显式同意」不接受 'yes' / 1 这类被 !! 压成 true 的值）
    if (key === 'quotaApiConsent') {
      if (typeof value !== 'boolean') return getPrefs()
      const prev = getPrefs().quotaApiConsent
      // 从关到开 = 他亲手打开了额度读取（设置页 / 额度面板的「开启」），同时放行，一次写盘
      const next: Prefs = { ...getPrefs(), quotaApiConsent: value, ...(!prev && value ? { quotaReleased: true } : {}) }
      cache = next
      writeFile(next)
      if (prev !== value) onQuotaConsentChanged?.(value)
      return next
    }
    // 权限档：同一份状态同时决定 Codex 启动页默认沙箱（渲染层读这里）与 omp 审批档（写 omp-setup.json）
    if (key === 'chatPermission') {
      invalidateSendGlobals()
      if (!isChatPermission(value)) return getPrefs()
      // 直接改粗粒度的权限档 = 放弃档位页存的细档沙箱、回到按它派生；不清的话 defaultSandbox 会压住这次改动，
      // 出现「选了完全放开，沙箱还是只读、omp 却已经 yolo」的错位
      const next: Prefs = { ...getPrefs(), chatPermission: value, defaultSandbox: undefined }
      cache = next
      writeFile(next)
      applyOmpApproval(value)
      return next
    }
    if (key === 'lastModelChoice') return rememberLastModelChoice(value)
    // 本机档位：转调唯一写入口（会广播 perf:tierChanged），不在这里直接 setPref
    if (key === 'perfTier') return setPerfTierPref(value)
    // 这一个的值是字符串或 undefined，不能走上面的 !!value —— 那会把 'keep' 压成 true
    if (key === 'clearShapesAfterSnapshot') {
      const v = value === 'keep' || value === 'clear' ? value : undefined
      return setPref(key, v)
    }
    return getPrefs()
  })
}
