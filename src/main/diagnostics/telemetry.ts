import {onConfirmedQuit} from '../runtime/quitBoundary.ts'
// 匿名使用统计。
//
// ============================ 采集边界 ============================
// **能采的只有下面 EVENTS 里列出的这几个计数器，加上时长和版本/系统大类。**
// 想加新字段，先问一句「这条数据泄露了用户在做什么吗」——
// 只要答案沾边，就不要加。以下几类是明令禁止的，不接受任何理由：
//
//   · 终端里的任何字符（命令、输出、报错）
//   · 文件路径、文件名、项目名、目录结构
//   · 与 AI 的对话内容、提示词、模型回答
//   · 密钥柜里的任何东西、剪贴板、粘贴的图片
//   · 任何能跨天认出同一个人的标识符 —— **唯一的例外**是用户自己加入改进计划后的随机设备编号（见下）
//
// 改进计划（2026-12-23，默认关）：加入后每条带 did / inst，崩溃和报错多发一条 e=err（只有类型、模块、位置指纹）。
// 加入之前一条带编号的都不发；匿名统计总开关关着时也不发。退出 / 重置 / 删除 = 先发 del=1，服务器没回应就留着重发。
// 协议在独立站仓库 docs/客户端设备编号协议.md；存取在 telemetryDevice.ts，错误字段在 telemetryErrors.ts。
//
// 没加入的人没有客户端 ID。UTC+8 的日 / 周 / 月首次、新装及第 1 / 7 / 30 天留存只报肯定标记。
// 用于判断的日期、活跃日数留在本机；使用龄也只报粗分桶（age=d1|d2_3|d4_7|d8_30|d30p）。
// 无法落账就不带 fl，交由服务端按 IP 估算；绝不能为了去重改传日期、天数、周编号或 ID。
//
// 上报走官网那个 /e 端点（nginx 直接 return 204 写日志，服务端零常驻进程），
// 用 t=app 和网页访问区分开。
import { join } from 'node:path'
import { guardedHandle, guardedOn } from '../ipcGuard'
import { app, BrowserWindow, net, powerMonitor } from 'electron'
import { getPrefs, onFirstRunChosen, markImprovementAsked, setImprovement } from '../prefs'
import { writeFileAtomic } from '../atomicFile.ts'
import { onCrashRecorded } from './crashReportsHost.ts'
import { readBook, telemetryFields, today } from './telemetryLedger'
import { createDevice, deleteConfirmed, pendingDeletes, readDevice, retireDevice } from './telemetryDevice.ts'
import { countError, errorFields, isErrorBook, type ErrorBook } from './telemetryErrors.ts'
import { ACTIVE_SAMPLE_MS, cappedActiveSeconds, isActiveSample } from './telemetryActive'
import { createLedger, createStartOnce, telemetryAllowed } from './telemetryGate'

const ENDPOINT = process.env.EAS_TELEMETRY_URL || 'https://eas.biily.top/e'
/** 开发构建默认不上报（调试时反复启停会把真实数据搅乱）。
 *  置 1 可以强行上报，**只用于把这条链路真机验证一遍**，别在日常开发里开着。 */
const FORCE_DEV = process.env.EAS_TELEMETRY_FORCE === '1'

/** 心跳间隔。崩溃时最多丢这么久的时长，同时不至于把日志刷爆 */
const HEARTBEAT_MS = Number(process.env.EAS_TELEMETRY_HEARTBEAT_MS) || 5 * 60 * 1000


/** 允许上报的计数器白名单。渲染层报上来的名字不在这里面就直接丢，
 *  免得日后有人顺手 bump 一个带项目名的 key 就把隐私承诺破了。 */
const EVENTS = [
  'term', // 新建终端
  'canvas', // 新建画布节点
  'voice', // 用了语音输入
  'image', // 往输入框贴/拖了图片
  'island', // 从灵动岛跳回会话
  'approve', // 在灵动岛处理了审批
  'view', // 切换终端/画布视图
  'agent' // 新建 AI 对话面板
] as const
type EventKey = (typeof EVENTS)[number]

/** 这段心跳的账：功能计数、上一次把时长报出去的时刻（只报增量，服务端累加）、在用毫秒数。
 *  全在 ledger 里一份（telemetryGate.ts，有单测）：不许发的那一格它会一并作废 */
const ledger = createLedger(() => Date.now())
let startedAt = Date.now()
let timer: ReturnType<typeof setInterval> | null = null
let sampler: ReturnType<typeof setInterval> | null = null

/** 这次运行里真正在用了多久。只在本机用：老用户升级后用上几分钟，才问改进计划那一句 */
let usedMs = 0
const ASK_AFTER_MS = process.env.EAS_VERIFY === '1' && !app.isPackaged && Number(process.env.EAS_IMPROVE_ASK_MS) >= 0 ? Number(process.env.EAS_IMPROVE_ASK_MS) : 5 * 60 * 1000

function sampleActivity(): void {
  try {
    if (isActiveSample(!!BrowserWindow.getFocusedWindow(), powerMonitor.getSystemIdleTime())) {
      ledger.addActive(ACTIVE_SAMPLE_MS)
      usedMs += ACTIVE_SAMPLE_MS
    }
  } catch {
    /* 采样失败就当这一格没在用，绝不能影响应用 */
  }
}

function osName(): string {
  if (process.platform === 'darwin') return 'macOS'
  if (process.platform === 'win32') return 'Windows'
  if (process.platform === 'linux') return 'Linux'
  return 'Other'
}

const live = (): boolean => app.isPackaged || FORCE_DEV
const allowed = (): boolean => telemetryAllowed(getPrefs()) && live()

/** 改进计划的编号字段。开关开着但编号文件没了（被手动删掉）就不带，不偷偷补一个 */
function deviceFields(): { did?: string; inst?: string } {
  if (!getPrefs().improvementPlan) return {}
  const d = readDevice(app.getPath('userData'))
  return d ? { did: d.did, inst: d.inst } : {}
}

/** 发一发就算了，不重试、不看响应。统计数据丢几条无所谓，
 *  为它做重试队列反而会在网络不好时反复占用带宽。 */
function send(params: Record<string, string | number>): void {
  // start / hb / quit 都走这里；在构造请求前读当天的本机状态并落账。
  let local: ReturnType<typeof telemetryFields> = {}
  if (params.t === 'app') {
    try { local = telemetryFields(app.getPath('userData'), Date.now()) } catch { /* 连 userData 都取不到：按 IP 估算 */ }
  }
  const payload: Record<string, string | number> = { ...params, ...local, ...deviceFields() }
  request(payload)
}

function request(payload: Record<string, string | number>, done?: () => void): void {
  const q = Object.entries(payload)
    .filter(([, v]) => v !== '' && v !== 0)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&')
  try {
    const req = net.request({ url: `${ENDPOINT}?${q}`, method: 'GET' })
    req.on('response', (res) => { res.on('data', () => {}); if (res.statusCode >= 200 && res.statusCode < 300) done?.() })
    req.on('error', () => {})
    req.end()
  } catch {
    /* 统计失败绝不能影响应用 */
  }
}

/** 上报一次：这一段的时长 + 期间的功能计数，然后清零重新计。
 *  reason 只有 hb / quit 两种，用来在服务端区分「还在用」和「退出了」。 */
function flush(reason: 'hb' | 'quit'): void {
  const got = ledger.take(telemetryAllowed(getPrefs()) && (app.isPackaged || FORCE_DEV))
  if (!got) return
  // 不许发（统计关 / 还没首启确认 / 开发构建）时 take 已把这段作废，打开后的第一条心跳不会带关着期间的；
  // 没时长也没动作（比如刚启动就退出）也返回 null
  const { sec, f } = got
  // 在用秒数不可能超过这段的总时长（采样粒度 15s 会略多算，这里封顶）
  const act = cappedActiveSeconds(sec, got.activeMs)

  send({
    t: 'app',
    e: reason,
    v: app.getVersion(),
    os: osName(),
    arch: process.arch,
    sec: sec > 0 ? sec : 0,
    act,
    f
  })
}

/** 把还没得到回应的删除请求发出去。这是用户自己要求的删除，所以不看统计开关 —— 里面只有要删的那个编号 */
function sendDeletes(): void {
  if (!live()) return
  const dir = app.getPath('userData')
  for (const did of pendingDeletes(dir)) {
    request({ t: 'app', del: 1, did }, () => { try { deleteConfirmed(dir, did) } catch { /* 下次再划 */ } })
  }
}

/** due = 现在可以问老用户了：匿名统计正开着、没问过、这次运行已经正常用了几分钟 */
export interface ImproveState { on: boolean; id: string | null; asked: boolean; due: boolean }
const improveState = (): ImproveState => {
  const p = getPrefs(), d = p.improvementPlan ? readDevice(app.getPath('userData')) : null
  return { on: p.improvementPlan && !!d, id: d ? d.did.slice(0, 4).toUpperCase() : null, asked: p.improvementAsked,
    due: !p.improvementAsked && allowed() && usedMs >= ASK_AFTER_MS }
}

/** 加入 / 退出。表过态就算问过，以后不再弹 */
function setPlan(on: boolean): ImproveState {
  const dir = app.getPath('userData')
  if (on) {
    if (!improveState().on) {
      // 加入之前攒的那一段照匿名发掉，不能带上编号
      flush('hb')
      // 开关是关的却还留着编号（偏好文件坏过、重建了）：旧的也请服务器删，不能一盖了之
      if (retireDevice(dir)) sendDeletes()
      createDevice(dir, Date.now())
    }
    setImprovement(true)
  } else {
    // 先关开关再退编号：中途出错也只会停在「不带编号」这一边
    setImprovement(false)
    if (retireDevice(dir)) sendDeletes()
  }
  return improveState()
}

/** 换一个编号：旧的请服务器删掉，新的从现在开始 */
function resetDevice(): ImproveState {
  const dir = app.getPath('userData')
  if (!improveState().on) return improveState()
  flush('hb')
  retireDevice(dir)
  sendDeletes()
  createDevice(dir, Date.now())
  return improveState()
}

/** 崩溃 / 报错统计：只对加入改进计划的设备，同一处一天最多 5 条（telemetryErrors.ts）。先记账再发 */
function reportError(input: Parameters<typeof errorFields>[0]): void {
  try {
    if (!allowed() || !deviceFields().did) return
    const fields = errorFields(input, app.getAppPath())
    const file = join(app.getPath('userData'), 'telemetry-errors.json')
    let old: ErrorBook | undefined
    try { old = readBook(file, isErrorBook) } catch { /* 账坏了就从头记，不能从此再也不报 */ }
    const book = countError(old, today(Date.now()), fields.ef)
    if (!book) return
    writeFileAtomic(file, JSON.stringify(book))
    send({ t: 'app', e: 'err', v: app.getVersion(), os: osName(), arch: process.arch, ...fields })
  } catch { /* 报错统计自己不许再出错 */ }
}

/** 启动事件：到点 / 首启确认两处谁先满足条件谁发，全程一条（见 telemetryGate.ts） */
const startOnce = createStartOnce(() => send({ t: 'app', e: 'start', v: app.getVersion(), os: osName(), arch: process.arch }))

export function bump(key: string, n = 1): void {
  if (!EVENTS.includes(key as EventKey)) return
  ledger.bump(key, n)
}

export function registerTelemetry(): void {
  guardedOn('telemetry:event', (_e, key: string) => bump(key))

  // 开关改了：开、关都清（2026-11-27 起无条件）。关掉时攒着的是没同意上报的数据；打开时之前那段是关着攒的，
  // 同样不能带进打开后的第一条心跳 —— 以前只在关掉时清，关着期间 bump / 采样照记，一打开就全发出去了
  guardedOn('telemetry:refresh', () => {
    ledger.reset()
  })

  // 改进计划（带设备编号）。开关只走这几条，不进 prefs:set 的白名单：开关和编号文件必须一起变
  guardedHandle('telemetry:improve', (_e, act: unknown, on: unknown) => {
    if (act === 'set' && typeof on === 'boolean') return setPlan(on)
    if (act === 'reset') return resetDevice()
    // 那张卡一露面就算问过：没回答就退出，下次也不再弹
    if (act === 'shown') markImprovementAsked()
    return improveState()
  })
  onCrashRecorded(reportError)

  // 首启确认（2026-11-26，首启 A 期 F10）：确认之前攒下的计数、时长、在用秒数一律作废 —— 那是用户还没同意时的数据，
  // 不该在确认后的第一条心跳里带出去；时长从确认这一刻起算。到点时还没确认、错过的那条 start 在这里补一次
  //（确认时统计关就不补）。不论选的是开还是关都清零。
  onFirstRunChosen(() => {
    ledger.reset()
    startOnce.confirmed(telemetryAllowed(getPrefs()) && (app.isPackaged || FORCE_DEV))
  })

  startedAt = Date.now()
  ledger.reset()
  // 启动事件单独报一次，好算「启动次数」；延迟一点，别和启动抢资源。全程只一次（createStartOnce）
  setTimeout(() => {
    startOnce.due(telemetryAllowed(getPrefs()) && (app.isPackaged || FORCE_DEV))
    sendDeletes()
  }, Number(process.env.EAS_TELEMETRY_START_MS) || 20_000)

  timer = setInterval(() => { flush('hb'); sendDeletes() }, HEARTBEAT_MS)
  sampler = setInterval(sampleActivity, ACTIVE_SAMPLE_MS)

  // 退出前尽力报最后一段。**不阻塞退出**：请求发出去就走，
  // 卡在这里等响应的话，网络不通时用户会觉得「关不掉」。
  //
  // 只报一次：实测 before-quit 在一次退出里会触发两遍（第二遍 sec=1），
  // 不去重的话服务端会把同一次会话记成两条。
  let quitReported = false
  onConfirmedQuit(() => {
    if (quitReported) return
    quitReported = true
    if (timer) clearInterval(timer)
    timer = null
    if (sampler) clearInterval(sampler)
    sampler = null
    flush('quit')
  })
}

/** 这次会话开了多久（秒）。目前只给调试看，没有对外接口 */
export function sessionSeconds(): number {
  return Math.round((Date.now() - startedAt) / 1000)
}
