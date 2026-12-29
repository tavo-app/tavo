
/** 选项集合的版本。**只在选项集合变化（加 / 删 / 改语义）时才加一** —— 加一会让所有人重弹一次。
 *  文案润色、换排版不加。 */
export const FIRST_RUN_CHOICE_VERSION = 1

/** AI 对话的默认权限档。界面只给两档：推荐的收紧档（权限档里的「标准」）与「放开」（存盘取值叫 full）。 */
export type ChatPermission = 'guarded' | 'full'

export interface FirstRunChoices {
  chatPermission: ChatPermission
  telemetry: boolean
  quotaApiConsent: boolean
}

/** 三项全收紧。给**认不出的输入**兜底用（sanitizeChoices、预选里缺字段）—— 垃圾值不能替用户打开任何东西；
 *  prefs.json 坏了（`damaged`）时确认前生效的值与页上预选也都是它（统计也关：分不清他是不是自己关过，不替他重开）。 */
export const TIGHT_CHOICES: FirstRunChoices = { chatPermission: 'guarded', telemetry: false, quotaApiConsent: false }

/** 新安装在用户点「确认」之前就生效的值（写进 prefs.json）：权限收紧、统计开（但确认前不发，见文件头）、额度**不读**（理由见文件头）。 */
export const FRESH_DEFAULTS: FirstRunChoices = { chatPermission: 'guarded', telemetry: true, quotaApiConsent: false }

/** 选择页上预先选中的值 = 「标准」档 + 统计开。点确认才生效。 */
export const FIRST_RUN_PRESELECT: FirstRunChoices = { chatPermission: 'guarded', telemetry: true, quotaApiConsent: true }

export function isChatPermission(v: unknown): v is ChatPermission {
  return v === 'guarded' || v === 'full'
}

/** Codex 启动页默认沙箱。收紧档 = 工作区内可写（越界写、联网直接被拦，没有逐次放行）。 */
export function codexSandboxFor(p: unknown): 'workspace-write' | 'danger-full-access' {
  return p === 'full' ? 'danger-full-access' : 'workspace-write'
}

/** 选了权限档之后原生 Harness（omp）该用哪一档审批。
 *  · 完全放开 → `yolo`
 *  · 收紧 → `write`（改文件不打断，执行命令前等批准）；**用户已经手动调得更严（always-ask）就保留** ——
 *    设置里那排三档按钮是更细的控制，收紧档不该把它往松里拧。 */
export function ompApprovalFor(p: ChatPermission, current?: unknown): 'always-ask' | 'write' | 'yolo' {
  if (p === 'full') return 'yolo'
  return current === 'always-ask' ? 'always-ask' : 'write'
}

/** omp 审批档从紧到松的次序 */
const OMP_STRICTNESS = { 'always-ask': 0, write: 1, yolo: 2 } as const

/** `next` 是否比 `current` **严格**更紧（相等不算）。顺序 always-ask < write < yolo；`current` 没写过 / 认不出的
 *  按 omp 自己的默认 yolo 算（同 omp/config.ts 的 safeApprovalMode）。
 *  首启确认没写成 prefs.json 时用（2026-11-25，S1 修复第 1 轮）：盘上那份 prefs 下次可能又读得出来，
 *  这次在 omp-setup.json 里写下的档位不能比它松 —— 只许往紧里写。 */
export function ompApprovalStricter(next: 'always-ask' | 'write' | 'yolo', current: unknown): boolean {
  const cur = current === 'always-ask' || current === 'write' ? current : 'yolo'
  return OMP_STRICTNESS[next] < OMP_STRICTNESS[cur]
}

/** 装机类型：全新安装 / 老用户 / 偏好文件坏了 */
export type InstallKind = 'fresh' | 'legacy' | 'damaged'

/** 这份 userData 是「全新安装」「老用户」还是「偏好文件坏了」。
 *
 *  `prefsFile` 是 prefs.json 读出来的样子（main/atomicFile.ts 的 readJsonFile）：`absent` 没有 · `ok` 读出一个对象 ·
 *  `bad` 写到一半 / 不是对象 / 读不到。**`bad` 不看痕迹一律 `damaged`** —— 以前它被当成「文件存在 = 老用户」，迁移成全放开。
 *
 *  老用户的判据：prefs.json 完好，或有应用自己写的数据文件（`projects.json` / `canvas.json`，
 *  与 initialLang.ts 的 LEGACY_MARKERS 同一口径 —— 没改过任何开关的老用户可能没有 prefs.json）。
 *
 *  未打包的验收 / 冒烟实例（EAS_VERIFY / EAS_SMOKE；正式包不认，见 main/verifyBoot/verifyEnv.ts）一律按老用户（坏文件也是）：几百个现有验收脚本靠旧默认值找元素、
 *  断言默认沙箱。要验首启页的脚本显式带 `EAS_VERIFY_FIRST_RUN=1`，走真实判定。 */
export function classifyInstall(o: {
  prefsFile: 'absent' | 'ok' | 'bad'
  legacyMarkers: boolean
  verifyInstance: boolean
  verifyFirstRun: boolean
}): InstallKind {
  if (o.verifyInstance && !o.verifyFirstRun) return 'legacy'
  if (o.prefsFile === 'bad') return 'damaged'
  return o.prefsFile === 'ok' || o.legacyMarkers ? 'legacy' : 'fresh'
}

/** 首次读 prefs 时要补写的字段；已经迁移过（两个新字段都在）返回 null。
 *
 *  · fresh：写入 FRESH_DEFAULTS，**不写版本号**（版本号只在用户真的点了之后才有 → 会弹）。
 *  · legacy：按升级前的实际行为迁移 —— 权限 `full`（旧的 Codex 启动页默认完全放开、omp 缺省 yolo）、
 *    额度 `已同意`（这是他一直在用的功能，不能升级后无声消失）、统计保留原值（文件里没有就是旧默认 true）；
 *    版本号记为当前版本、来源记 `migrated`（不弹，设置里可见可撤回）。
 *  · damaged：一律 TIGHT_CHOICES 三项 + 来源 `damaged`，**不写版本号**（会弹，预选也收紧，见 initialChoices）。
 *    不看 raw：坏文件里读出来的值不可信（调用方传 `{}`）。
 *
 *  fresh / legacy 逐字段只补缺的：文件里已有合法值的一律不动（「老用户既有选择不许被改动」）。 */
export function migrateFirstRunPrefs(
  raw: Record<string, unknown> | null,
  kind: InstallKind
): Record<string, unknown> | null {
  if (kind === 'damaged') {
    return {
      chatPermission: TIGHT_CHOICES.chatPermission,
      quotaApiConsent: TIGHT_CHOICES.quotaApiConsent,
      telemetry: TIGHT_CHOICES.telemetry,
      firstRunChoiceSource: 'damaged'
    }
  }
  if (raw && isChatPermission(raw.chatPermission) && typeof raw.quotaApiConsent === 'boolean') return null
  const has = <K extends string>(k: K, ok: (v: unknown) => boolean): boolean => !!raw && ok(raw[k])
  const isBool = (v: unknown): boolean => typeof v === 'boolean'
  const patch: Record<string, unknown> = {}
  if (kind === 'fresh') {
    if (!has('chatPermission', isChatPermission)) patch.chatPermission = FRESH_DEFAULTS.chatPermission
    if (!has('quotaApiConsent', isBool)) patch.quotaApiConsent = FRESH_DEFAULTS.quotaApiConsent
    if (!has('telemetry', isBool)) patch.telemetry = FRESH_DEFAULTS.telemetry
    return patch
  }
  if (!has('chatPermission', isChatPermission)) patch.chatPermission = 'full'
  if (!has('quotaApiConsent', isBool)) patch.quotaApiConsent = true
  if (!has('telemetry', isBool)) patch.telemetry = true
  if (!has('firstRunChoiceVersion', isVersion)) {
    patch.firstRunChoiceVersion = FIRST_RUN_CHOICE_VERSION
    patch.firstRunChoiceSource = 'migrated'
  }
  return patch
}

function isVersion(v: unknown): boolean {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0
}

/** 该不该弹首启选择页：从没选过，或选过的那一版选项集合比现在旧。 */
export function shouldShowFirstRunChoice(prefs: object): boolean {
  const p = prefs as { firstRunChoiceVersion?: unknown }
  return !(isVersion(p.firstRunChoiceVersion) && (p.firstRunChoiceVersion as number) >= FIRST_RUN_CHOICE_VERSION)
}

/** 弹出时预先选中哪几项。**从没选过 → FIRST_RUN_PRESELECT（标准档 + 统计开）**；偏好文件坏了（没有版本号、来源 `damaged`）
 *  → TIGHT_CHOICES（三项全收紧：坏文件里分不清他原来选的是什么，不替他打开任何一项）；
 *  因选项集合升级而重弹 → 沿用他现在的值（重弹是为了问新加的那一项，不是借机把他已经选过的拧回去）。 */
export function initialChoices(prefs: object): FirstRunChoices {
  const p = prefs as { firstRunChoiceVersion?: unknown; firstRunChoiceSource?: unknown; chatPermission?: unknown; telemetry?: unknown; quotaApiConsent?: unknown }
  if (!isVersion(p.firstRunChoiceVersion)) return p.firstRunChoiceSource === 'damaged' ? { ...TIGHT_CHOICES } : { ...FIRST_RUN_PRESELECT }
  return {
    chatPermission: isChatPermission(p.chatPermission) ? p.chatPermission : TIGHT_CHOICES.chatPermission,
    telemetry: typeof p.telemetry === 'boolean' ? p.telemetry : TIGHT_CHOICES.telemetry,
    quotaApiConsent: typeof p.quotaApiConsent === 'boolean' ? p.quotaApiConsent : TIGHT_CHOICES.quotaApiConsent
  }
}

/** 现在能不能读钥匙串取 Claude 额度（2026-11-26，首启 A 期 F8）：同意了**且**没被扣住。
 *  `quotaReleased` 三态：没有这个字段 = 放行（老用户，行为与加字段之前一字不差）；`false` = 扣住（新装首启确认后、
 *  或系统框被拒 / 没理）；`true` = 放行（用户点了「额度」/「读取」，或在设置里从关到开）。
 *  扣住的意思：同意本身还在，只是等用户亲手点一下再读 —— 开软件就读的话，macOS 的钥匙串授权框会在他还没看清界面时弹出来。 */
export function quotaMayRead(p: { quotaApiConsent: boolean; quotaReleased?: boolean }): boolean {
  return p.quotaApiConsent === true && p.quotaReleased !== false
}

/** 渲染层传来的选择。认不出的字段一律按收紧项 —— 宁可紧，不可误放。 */
export function sanitizeChoices(v: unknown): FirstRunChoices {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  return {
    chatPermission: o.chatPermission === 'full' ? 'full' : 'guarded',
    telemetry: o.telemetry === true,
    quotaApiConsent: o.quotaApiConsent === true
  }
}
