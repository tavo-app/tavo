import {applicationHome} from './appHome.ts'
// 额度用量的采集与落盘。两个 CLI 两条路，汇到同一份快照里广播给渲染层。
//
// 取数细节见 shared/quota.ts 的文件头。这里只管「什么时候采、存哪、怎么发」。

import { guardedHandle } from './ipcGuard'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { app, BrowserWindow } from 'electron'
import {
  codexQuotaFromLine,
  claudeQuotaFromStatusline,
  claudeQuotaFromUsageApi,
  claudeQuotaWindowFromEvent,
  shouldReplaceWindow,
  pruneByAccount,
  withAccountCodex,
  type QuotaSnapshot,
  type CliQuota,
  type QuotaWindow
} from '../shared/quota.ts'
import { fetchUsage, onKeychainDenied, resetUsageState, setSecurityBin, setSecurityTimeoutMs, setUsageConsentGate, setUsageTrace } from './quotaApi'
import { getPrefs, holdQuota, onQuotaConsentPref } from './prefs'
import { quotaMayRead } from '../shared/firstRunChoice.ts'
import { migrateLegacyOmpQuota, nextOmpProviderSnapshot, ompQuotaReportsFromUsageJson } from '../shared/ompQuota.ts'
import { accountsStore } from './accounts/service.ts'
import { readOmpUsage } from './agentChat/omp/launch.ts'
import { hostPaths } from './agentChat/omp/host.ts'
import { ompAdapter } from './agentChat/adapters/omp.ts'
import { writeFileAtomic } from './atomicFile.ts'

function storeFile(): string {
  return path.join(app.getPath('userData'), 'quota.json')
}

let snapshot: QuotaSnapshot = {}

/** 手机端额度动作（`quota`）读这一份——返回的是活对象（不拷贝），约定调用方只读、只拿来 build 回包，不得改它 */
export function getQuotaSnapshot(): QuotaSnapshot {
  // 验收实例才有（EAS_VERIFY=1 + 未打包 + EAS_VERIFY_QUOTA_FILE）：手机额度验收要在运行中换快照（Claude 92% / 清空），
  // 真实采集没法按需造数。文件每次现读；读不出 = 用真实快照。正式包里恒走下一行
  const f = process.env.EAS_VERIFY === '1' && !app.isPackaged ? process.env.EAS_VERIFY_QUOTA_FILE : undefined
  if (f) {
    try {
      const o: unknown = JSON.parse(fs.readFileSync(f, 'utf8'))
      if (o && typeof o === 'object' && !Array.isArray(o)) return o as QuotaSnapshot
    } catch { /* 读不出就用真实的 */ }
  }
  return snapshot
}

function load(): void {
  try {
    const raw = JSON.parse(fs.readFileSync(storeFile(), 'utf8')) as QuotaSnapshot & Parameters<typeof migrateLegacyOmpQuota>[0]
    if (raw && typeof raw === 'object') {
      snapshot = { ...raw, ompByProvider: raw.ompByProvider ?? migrateLegacyOmpQuota(raw) }
      const legacy = snapshot as Record<string, unknown>
      delete legacy.omp
      delete legacy.ompStatus
      delete legacy.ompAccountKey
    }
  } catch {
    /* 没有就是没有 —— 第一次跑、或者文件坏了，都当空的重来 */
  }
}

function save(): void {
  try {
    writeFileAtomic(storeFile(), JSON.stringify(snapshot))
  } catch (e) {
    console.error('[quota] 落盘失败', e)
  }
}

function broadcast(): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('quota:data', snapshot)
  }
}

function merge(cli: 'claude' | 'codex', q: CliQuota | null): void {
  if (!q) return
  const prev = snapshot[cli]
  // 同一个时刻的重复数据不重复广播 —— statusline 每隔几秒就回传一次
  if (
    prev &&
    prev.primary?.percent === q.primary?.percent &&
    prev.secondary?.percent === q.secondary?.percent
  ) {
    return
  }
  snapshot = { ...snapshot, [cli]: q }
  save()
  broadcast()
}

/** Claude 侧：statusline 转发脚本回传的那份 JSON。
 *
 *  **五小时和七天两个窗口都在这里**，headless 事件流里没有（见 shared/quota.ts）。
 *  它的 used_percentage 已经是 0–100，不用换算。 */
/** 一格数据「旧到没有参考意义」的门槛。超过它，事件流那条只在跨阈值时才报的补充值
 *  才允许盖掉 statusline 留下的旧值——否则宁可继续显示旧的精确值。 */
const STALE_MS = 10 * 60_000

/** **按窗口写入的唯一入口**。Claude 的两条来源都走它。返回「有没有真的改动」。
 *
 *  为什么必须收口（2026-08-22 对抗性审查揪出的两个真 bug）：
 *
 *  · **statusline 那条原来走整体替换**，而它的 payload 是**条件展开**的——
 *    Claude Code 2.1.240 的二进制里带着官方注释
 *    `Optional: 5-hour session limit (may be absent)`，转发脚本又是原样透传。
 *    只带一个窗口时，整体替换会把另一格连同 resetsAt 一起抹掉**并落盘**，
 *    重开软件也回不来——正是本文件注释里说要防的「比不更新更让人困惑」，方向反了。
 *
 *  · **两条来源对同一格给出的数字差 1**（statusline 报 79，事件流 0.796×100 四舍五入成 80），
 *    而原来两处去重都只比 percent、从不比时间戳，于是谁后到谁说了算，79/80 无限横跳。
 *    80 正好是 QuotaBar 的告警阈值，颜色也跟着红/不红地闪。 */
function putWindow(slot: 'primary' | 'secondary', w: QuotaWindow): boolean {
  const prev = snapshot.claude
  const old = prev?.[slot]
  if (!shouldReplaceWindow(old, w, STALE_MS)) return false
  // 同一条数据重复到达（statusline 每隔几秒就回传一次）不值得落盘 + 广播
  if (old && old.percent === w.percent && old.resetsAt === w.resetsAt && old.src === w.src) return false
  snapshot = {
    ...snapshot,
    claude: {
      ...(prev ?? { updatedAt: 0 }),
      [slot]: w,
      // 保留 CLI 级时间戳只为兼容落盘格式；**显示新鲜度请用每格自己的 at**
      updatedAt: Math.max(prev?.updatedAt ?? 0, w.at)
    }
  }
  return true
}

/** Claude 侧：statusline 转发脚本回传的那份 JSON。
 *
 *  **五小时和七天两个窗口都在这里**（但都可能缺席，见 putWindow 的注释），
 *  headless 事件流里没有（见 shared/quota.ts）。
 *  它的 used_percentage 已经是 0–100，不用换算。 */
export function ingestStatusline(data: unknown): void {
  const q = claudeQuotaFromStatusline(data, Date.now())
  if (!q) return
  // **只写它这次真的带来的窗口**，缺席的那一格保持原样
  let changed = false
  if (q.primary) changed = putWindow('primary', q.primary) || changed
  if (q.secondary) changed = putWindow('secondary', q.secondary) || changed
  if (changed) {
    save()
    broadcast()
  }
}

export function ingestChatQuota(e: {
  window: string
  utilization?: number
  resetsAt?: number
}, accountId?: string): void {
  const hit = claudeQuotaWindowFromEvent(e.window, e.utilization, e.resetsAt, Date.now())
  if (!hit) return
  // 非主账号没有额度直连（R6）。只存它自己在这段对话确实上报的窗口，
  // 供额度条显式切换查看；绝不影响默认主账号视图。
  if (accountId && accountId !== 'default') {
    const prev = snapshot.byAccount?.[accountId]?.claude
    if (!shouldReplaceWindow(prev?.[hit.slot], hit.w, STALE_MS)) return
    const claude = { ...(prev ?? { updatedAt: hit.w.at }), [hit.slot]: hit.w, updatedAt: hit.w.at }
    snapshot = { ...snapshot, byAccount: { ...snapshot.byAccount, [accountId]: { ...snapshot.byAccount?.[accountId], claude } } }
    save()
    broadcast()
    return
  }
  if (putWindow(hit.slot, hit.w)) {
    save()
    broadcast()
  }
}

/** 两次真实 HTTP 之间的最小间隔。**不是为了省钱**（这条不花推理 token），
 *  是为了不让一串快问快答把同一个接口连打十几次。 */
const API_MIN_GAP_MS = 10_000

/** turn.done 之后等多久再打接口。**必须有这个延迟**：额度是服务端结算的，
 *  紧贴着 turn.done 打过去，拿到的可能还是这一轮计入之前的数。
 *  顺带把「连着好几轮飞快跑完」合并成一次请求。 */
const API_DEBOUNCE_MS = 2000

let apiTimer: NodeJS.Timeout | null = null
let apiLastAt = 0
let apiInFlight = false

/** 真的去打一次接口，并把结果并进快照。**任何失败都安静吞掉** ——
 *  事件流那条路还在兜着，为一个百分比惊动用户不值当。 */
async function refreshFromApi(): Promise<void> {
  if (apiInFlight) return
  apiInFlight = true
  try {
    const now = Date.now()
    const got = await fetchUsage(now)
    if (!got) return
    // **先认账号再写数**：换过账号的话，落盘里那份是别人的额度，
    // 不能让它跟新账号的数据混在同一份快照里（见 QuotaSnapshot.claudeAccountUuid）
    if (got.accountUuid && snapshot.claudeAccountUuid && got.accountUuid !== snapshot.claudeAccountUuid) {
      snapshot = { ...snapshot, claude: undefined, claudeAccountUuid: got.accountUuid }
    } else if (got.accountUuid && !snapshot.claudeAccountUuid) {
      snapshot = { ...snapshot, claudeAccountUuid: got.accountUuid }
    }
    apiLastAt = Date.now()
    const q = claudeQuotaFromUsageApi(got.data, apiLastAt)
    if (!q) return
    // 走 putWindow 而不是整体替换 —— 理由见 putWindow 的注释（2026-08-22 的旧事故）。
    // 这条通道两个窗口总是齐的，但收口是纪律，不因为「这次齐」就绕过去。
    let changed = false
    if (q.primary) changed = putWindow('primary', q.primary) || changed
    if (q.secondary) changed = putWindow('secondary', q.secondary) || changed
    if (changed) {
      save()
      broadcast()
    }
  } finally {
    apiInFlight = false
  }
}

export function scheduleApiRefresh(): void {
  if (apiTimer) clearTimeout(apiTimer)
  const since = Date.now() - apiLastAt
  const wait = Math.max(API_DEBOUNCE_MS, API_MIN_GAP_MS - since)
  apiTimer = setTimeout(() => {
    apiTimer = null
    void refreshFromApi()
  }, wait)
}

/** Codex 侧：读它自己最新那份会话日志。
 *
 *  headless 流里没有额度（2026-08-21 实测），只能来这儿捞。
 *  **额度是账号级的**，所以不必关心是哪个会话 —— 取最近改过的那个文件，
 *  从**尾部往前**找第一条带 rate_limits 的行（最新的那条才是当前用量）。
 *
 *  只读 8KB 尾巴：rollout 日志可能几十兆，为一个百分比整份读进来不值当。 */
function readCodexQuota(root: string = path.join(applicationHome(), '.codex', 'sessions')): CliQuota | null {
  try {
    let newest: { file: string; mtime: number } | null = null
    // 目录结构是 <年>/<月>/<日>/rollout-*.jsonl，深度固定，不做无界递归
    for (const y of fs.readdirSync(root)) {
      for (const m of fs.readdirSync(path.join(root, y))) {
        for (const d of fs.readdirSync(path.join(root, y, m))) {
          const dir = path.join(root, y, m, d)
          for (const f of fs.readdirSync(dir)) {
            if (!f.endsWith('.jsonl')) continue
            const full = path.join(dir, f)
            const mt = fs.statSync(full).mtimeMs
            if (!newest || mt > newest.mtime) newest = { file: full, mtime: mt }
          }
        }
      }
    }
    if (!newest) return null
    const size = fs.statSync(newest.file).size
    const start = Math.max(0, size - 8192)
    const fd = fs.openSync(newest.file, 'r')
    const buf = Buffer.alloc(size - start)
    fs.readSync(fd, buf, 0, buf.length, start)
    fs.closeSync(fd)
    const lines = buf.toString('utf8').split('\n')
    const now = Date.now()
    // 从后往前 —— 最新那条才是当前用量
    for (let i = lines.length - 1; i >= 0; i--) {
      const q = codexQuotaFromLine(lines[i], now)
      if (q) return q
    }
    return null
  } catch {
    return null // 没装 codex、没跑过、格式变了 —— 一律当没有
  }
}

/** 非主账号的 Codex 额度：读**这个账号自己配置目录**下的会话日志（它自己的对话写下的，不读任何凭证），存进 `byAccount`，
 *  供额度环旁的切换图标查看；主账号那份仍走上面的 readCodexQuota()，两边互不混。登记表里已删的账号顺手清掉。 */
function refreshAccountCodex(): void {
  try {
    const st = accountsStore().get()
    const dirs = accountsStore().configDirs().accounts
    let next = pruneByAccount(snapshot.byAccount, new Set(st.accounts.map((a) => a.id)))
    for (const a of st.accounts) {
      const dir = a.cli === 'codex' ? dirs[a.id] : undefined
      if (dir) next = withAccountCodex(next, a.id, readCodexQuota(path.join(dir, 'sessions')))
    }
    if (next !== snapshot.byAccount) {
      snapshot = { ...snapshot, byAccount: next }
      save()
      broadcast()
    }
  } catch {
    /* 登记表读不到 / 目录不存在：当没有 */
  }
}

/** 多久扫一次 Codex 日志。额度是分钟级变化的东西，30 秒足够；
 *  而且只读 8KB 尾巴，代价很小。 */
const CODEX_POLL_MS = 30_000

// ── omp：第三条采集路 ─────────────────────────────────────────────────────
//
// 与 Claude / Codex 都不同：**起一个短命进程去问它**（`omp usage --json`）。
// 事件流里只有花费与上下文占用，订阅额度只有这条路拿得到。
//
// **不走 merge() 也不走 putWindow()**：那两个是为「多来源部分载荷」写的
// （Claude 有三条来源、statusline 的 payload 是条件展开的）。omp 是单来源全量载荷，
// 形状和 Codex 一样 —— 逐格写入反而会让消失的窗口永不清除。
// 换账号要整个丢掉那一半，判据与 `claudeAccountUuid` 同一条。
// 纯逻辑（挑哪两条、单位换算、换账号、同值不广播）全在 `shared/ompQuota.ts`，有单测。

/** 两次真实调用之间的最小间隔。**按 omp 自己的缓存定的**：它的 usage 报告 TTL 是
 *  5 分钟、还带 ±25% 抖动（上游 `auth-storage.ts` 的 ttlJitter），最长 6.25 分钟。
 *  照 Codex 那边 30 秒的节奏轮询，只是在反复冷启动一个 128MB 的进程去读同一份缓存。 */
const OMP_MIN_GAP_MS = 6.25 * 60_000
/** 定时兜底。真正的触发点是「omp 会话跑完一轮」，这个只是它长时间没跑时的补拉。 */
const OMP_POLL_MS = 10 * 60_000
/** 连着这么多次读到空 reports 就停掉定时器。
 *
 *  **必须有这道门**：API key 模式（没订阅）下 reports 恒为空，而这是常态。
 *  没有它的话，一个从没配过 omp 的用户从升级当天起，每 10 分钟被拉起一个 128MB 的
 *  Bun 进程去打一串必然失败的网络请求 —— 而「失败一律静默」意味着它永远不会自己停。
 *  omp 会话跑完一轮那条触发路仍然留着，所以真配上了还是会恢复。 */
const OMP_EMPTY_GIVE_UP = 3

let ompTimer: NodeJS.Timeout | null = null
let ompLastAt = 0
let ompInFlight = false
let ompEmptyStreak = 0

/** 真的去问一次。任何失败都安静吞掉。 */
async function refreshOmp(): Promise<void> {
  if (ompInFlight) return
  ompInFlight = true
  try {
    const payload = await readOmpUsage(hostPaths())
    ompLastAt = Date.now()
    const incoming = ompQuotaReportsFromUsageJson(payload, ompLastAt)
    const next = nextOmpProviderSnapshot(snapshot.ompByProvider ?? {}, incoming, payload !== null)
    if (next) {
      snapshot = { ...snapshot, ompByProvider: next }
      save()
      broadcast()
    }
    const hasReady = Object.values(incoming).some((entry) => entry.status === 'ready')
    if (payload !== null && !hasReady) {
      if (++ompEmptyStreak >= OMP_EMPTY_GIVE_UP && ompTimer) {
        clearInterval(ompTimer)
        ompTimer = null
      }
    } else if (hasReady) {
      ompEmptyStreak = 0
    }
  } finally {
    ompInFlight = false
  }
}

/** 排一次 omp 额度刷新。**omp 会话每跑完一轮都会叫它**，所以必须幂等且便宜。
 *  与 Claude 那条 `scheduleApiRefresh` 是两个独立的节流状态 —— 共用会让两条路互相压制。 */
export function scheduleOmpRefresh(): void {
  if (Date.now() - ompLastAt < OMP_MIN_GAP_MS) return
  void refreshOmp()
}

/** 撤回额度读取同意：停掉排着的那次、清 quotaApi 的内存状态，并把**接口直连来的**格子从快照里拿掉
 *  （statusline / 对话事件那两条不碰钥匙串，照旧保留）—— 界面随即显示「未启用」，而不是挂着一个
 *  再也不会更新的旧数。 */
function onConsentChanged(on: boolean): void {
  if (!on) {
    if (apiTimer) clearTimeout(apiTimer)
    apiTimer = null
    resetUsageState()
    const c = snapshot.claude
    if (c && (c.primary?.src === 'api' || c.secondary?.src === 'api')) {
      const keep = (w?: QuotaWindow): QuotaWindow | undefined => (w && w.src !== 'api' ? w : undefined)
      const primary = keep(c.primary)
      const secondary = keep(c.secondary)
      snapshot = { ...snapshot, claude: primary || secondary ? { ...c, primary, secondary } : undefined }
      save()
    }
    broadcast()
    return
  }
  // 刚同意：立刻取一次，不等下一轮对话
  apiLastAt = 0
  void refreshFromApi()
}

/** `whenFirstRunChosen`：首启选择确认之后（已确认过的当场）调一次（index.ts 注入；首启 C 期任务 6 修订 1） */
export function registerQuotaHandlers(o: { whenFirstRunChosen: (fn: () => void) => void }): void {
  load()
  // 同意闸接到偏好上（quotaApi 缺省是关的，见它的纪律 5）：同意了**且**没被扣住（新装首启确认后要等点「额度」，F8）
  setUsageConsentGate(() => quotaMayRead(getPrefs()))
  onQuotaConsentPref(onConsentChanged)
  // 系统框被拒 / 没理：扣回「已同意，还没读取」，不再每轮重弹（prefs 会把整份偏好推给渲染层）
  onKeychainDenied(() => holdQuota())
  // 验收实例换成假 security（记次数、按要求回 0 / 44 / 128 / 36 / 睡）：验收绝不跑真的 /usr/bin/security。正式包恒不认
  if (!app.isPackaged && process.env.EAS_VERIFY === '1') {
    setUsageTrace(true)
    if (process.env.EAS_VERIFY_SECURITY_BIN) setSecurityBin(process.env.EAS_VERIFY_SECURITY_BIN)
    const ms = Number(process.env.EAS_VERIFY_SECURITY_TIMEOUT_MS)
    if (ms) setSecurityTimeoutMs(ms)
  }
  guardedHandle('quota:get', (): QuotaSnapshot => snapshot)
  // 开软件先拉一次：落盘那份可能是昨天的，甚至可能是**上一个账号的**
  // （见 QuotaSnapshot.claudeAccountUuid）。这一次请求同时兼任账号校验。
  // 没同意时 fetchUsage 第一行就返回，不碰钥匙串。
  void refreshFromApi()
  const tick = (): void => {
    merge('codex', readCodexQuota())
    refreshAccountCodex()
  }
  tick()
  // 轮询留着当兜底：fs.watch 在某些文件系统上会漏事件，
  // macOS 的 recursive 监听对「监听之后才创建的深层目录」也不总是可靠。
  setInterval(tick, CODEX_POLL_MS)
  watchCodex(tick)

  // omp 那条：**两道门之后才注册定时器**。
  // ① 包里没有这个平台的二进制（或被改名）→ 根本不注册；
  // ② 注册之后连着几次读到空 reports 也会自己停（见 OMP_EMPTY_GIVE_UP）。
  // 少这两道门，只用 Claude 的用户会被一个跟他毫无关系的功能每 10 分钟拖一次。
  // ③ 首启确认之前不排（首启 C 期任务 6 修订 1，真机假 omp 抓到的：启动就起 `omp usage --json`）
  o.whenFirstRunChosen(() => {
    void ompAdapter.detect(hostPaths()).then((ok) => {
      if (!ok) return
      void refreshOmp()
      ompTimer = setInterval(() => void refreshOmp(), OMP_POLL_MS)
    })
  })
}

/** 盯住 Codex 的会话日志目录 —— 它一写盘就重读。
 *
 *  「CLI 刚答完就该更新」靠的是这条：光轮询的话，一轮对话结束后最坏要干等
 *  30 秒额度才动，看着就像没反应。**额度是账号级的**，所以不必关心是哪个会话
 *  在写、更不必逐个窗口去挂监听 —— 任何一个窗口里的 codex 写了日志，
 *  这里都会收到。 */
function watchCodex(tick: () => void): void {
  const dir = path.join(applicationHome(), '.codex', 'sessions')
  try {
    let t: NodeJS.Timeout | null = null
    fs.watch(dir, { recursive: true }, () => {
      // 防抖：一轮对话会连着写好几行，300ms 内的抖动合成一次读
      if (t) clearTimeout(t)
      t = setTimeout(tick, 300)
    })
  } catch {
    /* 没装 codex、目录还不存在 —— 轮询照旧兜着，不值得报错 */
  }
}
