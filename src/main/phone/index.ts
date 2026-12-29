// 手机端功能的生命周期与 IPC。**状态的唯一持有者是这里**——
// server.ts 通过 hooks 读写，pairing.ts 是纯函数不持有，store.ts 只负责落盘。
// 一份状态一个主人，否则「现在到底配没配上」会有两个答案。
//
// ── 第 1 道锁：默认关，等于不存在 ──────────────────────────────────
// enabled=false 时**根本不调 server.start()**，不是「监听了但拒绝」。
// 装了没用过这个功能的人，`lsof` 里看不到任何新端口，userData 里连
// phone.json 都不该有（见 store.ts 的 load）。
import { tm } from '../../shared/i18n/current.ts'
import { guardedHandle } from '../ipcGuard'
import { app, BrowserWindow, Notification } from 'electron'
import crypto from 'crypto'
import fs from 'fs'

import {
  addDevice,
  approve,
  cancelPair,
  claimLive,
  emptyState,
  PAIR_TTL_MS,
  revoke,
  sameRequest,
  setEnabled,
  setTunnel,
  type Device,
  type PhoneState,
  type TunnelPrefs
} from './pairing'
import type { PhoneStatus } from '../../shared/types'
import * as audit from './audit'
import { getIdentity, hasIdentity, reset as resetIdentity } from './identityStore'
import { accountSignedIn, syncAccountDevice, verifyPairTicket } from '../account'
import { onRelayEntitlementChanged, relayEntitlement } from '../account/entitlement'
import path from 'path'
import { createPinGate } from './pinGate'
import { createPinPairing } from './pinPair'
import { load, save } from './store'
import { startTunnel, type TunnelHandle, type TunnelState } from './tunnelClient'
import { createPushService, type PushService } from './push'
import { registerRoomHandlers, roomHandle } from '../room'
import {
  auditPair,
  closeLan,
  currentNotices,
  dropAssetTickets,
  endpoint,
  isLanOpen,
  isLanOpening,
  isRunning,
  lanList,
  listenList,
  openLan,
  registerPhoneQueryReply,
  setIssuedToken,
  start,
  stop
} from './server'
import { createLanFollower, type LanNote, type OpenResult } from './lanFollow'
import type { Net } from './netHint'

let state: PhoneState = emptyState()

// ── 隧道（在外面用）────────────────────────────────────────────────
/** 内置的隧道服务器。用户没自定义时用它。
 *
 *  **为什么是 eas.biily.top 而不是 tunnel.eas.biily.top**（2026-08-30 部署时定的）：
 *  用现成的域名就能复用它那张真证书 —— 零 DNS 记录、零新证书、零 certbot 配置。
 *  代价是以后想把隧道搬到独立机器时，这个端点得继续留着或者推一次 app 更新。
 *  分发之前改成独立子域更好，那需要先加一条 DNS 记录。
 *
 *  **端口不是 443**：39.105 上的 443 被宝塔管的 nginx 占着 5 个生产站，
 *  抢它要改所有站点的 listen —— 那是「动别人的」。8443 在家宽和 4G 上
 *  都不受限；少数公司/酒店网络会拦，那时候再加一条端点就行（app 是依次试的）。
 *  **8443 需要在阿里云安全组里放行**，主机防火墙是关着的。 */
const DEFAULT_TUNNEL = { host: 'eas.biily.top', port: 8443 }

let tunnel: TunnelHandle | null = null
/** 这条隧道是接着本机哪个端口起的。隧道专用口换了端口（服务关了重开、重置身份）就得重起隧道——
 *  隧道客户端启动时就把本机端口记死了，不重起的话它会一直往一个已经关掉的端口转发，在外面的手机全连不上 */
let tunnelLocalPort = 0
let tunnelState: TunnelState = 'off'
let tunnelDetail: string | undefined

/** 推送（2026-10-21，push.ts）：在 registerPhoneHandlers 里建（要读 userData） */
let push: PushService | null = null

/** 验收用：信任本机隧道服务器的自签证书。正式包、非验收实例一律不认这个环境变量 */
function verifyTunnelCa(): { ca?: string } {
  if (process.env.EAS_VERIFY !== '1' || app.isPackaged) return {}
  const f = process.env.EAS_VERIFY_TUNNEL_CA
  if (!f) return {}
  try {
    return { ca: fs.readFileSync(f, 'utf8') }
  } catch {
    return {}
  }
}

/** 隧道该不该跑。**两个开关都得开** —— 总开关关着时本地服务都没起，
 *  没有东西可以被隧道过去；隧道开关关着是用户明确不想在外面用。 */
function syncTunnel(): void {
  const ep = endpoint()
  // 要的是隧道专用口（A3），否则没有东西可以被隧道过去。**不看局域网那两个口开没开**（2026-11-27）：
  // 局域网口现在会随网络开关（lanFollow.ts），电脑没连局域网、或者换了网络还没人要用时它是关着的——
  // 那正是手机只能走隧道的时候，隧道不能跟着停
  const wantBase = state.enabled && state.tunnel.enabled && !!ep && ep.tunnelPort > 0
  // 订阅口子：用户开着「在外面也能连」但没有权益 → 不去连（省一次必被拒的连接），界面显示原因。
  // 现在 relayEntitlement() 永远放行。服务器才是真正的执法者，这里只是体验优化
  const ent = relayEntitlement(app.isPackaged)
  if (wantBase && !ent.allowed) {
    if (tunnel) {
      tunnel.stop()
      tunnel = null
    }
    tunnelState = 'error'
    tunnelDetail = ent.reason ?? 'plan-required'
    pushStatus()
    return
  }
  const want = wantBase
  if (!want) {
    if (tunnel) {
      tunnel.stop()
      tunnel = null
    }
    if (tunnelState !== 'off') {
      tunnelState = 'off'
      tunnelDetail = undefined
      pushStatus()
    }
    return
  }
  // 已经在跑、接的也还是现在这个本机端口：不动。端口换了（见 tunnelLocalPort）就收掉重起
  if (tunnel && tunnelLocalPort === ep.tunnelPort) return
  if (tunnel) {
    tunnel.stop()
    tunnel = null
  }
  tunnelLocalPort = ep.tunnelPort
  const id = getIdentity()
  tunnel = startTunnel({
    host: state.tunnel.host || DEFAULT_TUNNEL.host,
    port: state.tunnel.port || DEFAULT_TUNNEL.port,
    agentKey: id.agentKey,
    tunnelId: id.tunnelId,
    // **接到隧道专用的 TLS 口（127.0.0.1），不是明文口** —— 隧道里跑的必须是手机到本机的
    // 那条端到端 TLS。接到明文口的话，隧道运营方就能读到内容了。
    // 用专用口而不是局域网那个 TLS 口（2026-10-03，A3）：服务端由此知道请求来自隧道，隧道上只许凭票绑定
    localHost: '127.0.0.1',
    localPort: ep.tunnelPort,
    // 订阅口子：现在没有令牌，所以什么都不会多发
    entitlement: () => relayEntitlement(app.isPackaged).token,
    // 服务器说了 caps push：设置里「推不推得出去」跟着刷新
    onCaps: () => pushStatus(),
    // 验收：本机起的隧道服务器是自签证书，只在验收实例（EAS_VERIFY=1、未打包）里额外信任那一张
    ...verifyTunnelCa(),
    onState: (s, d) => {
      tunnelState = s
      tunnelDetail = d
      pushStatus()
    }
  })
}

/** 有配对请求时发一条系统通知（定稿 D2：全局弹窗 + 系统通知）。窗口就在前台时不发 —— 弹窗已经在眼前了。
 *  点通知把窗口叫到前面。通知里不放安全码：核对必须看电脑上的弹窗和手机，通知可能被同步到别的设备 */
function notifyClaim(): void {
  const p = state.pending
  if (!p?.claimed || !Notification.isSupported()) return
  const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
  if (win?.isFocused()) return
  const n = new Notification({
    title: tm('errCore.phone.pairNotifyTitle'),
    body: tm(p.remote ? 'errCore.phone.pairNotifyRemote' : 'errCore.phone.pairNotifyLan', { name: p.deviceName ?? tm('errCore.phone.defaultName') })
  })
  n.on('click', () => { if (win && !win.isDestroyed()) { win.show(); win.focus() } })
  n.show()
}

/** 手机连接码相关的系统通知：**绑定成功**和**进入锁定**各一条，你不在场也能事后撤销（设计文档「留痕与通知」）。
 *  窗口在前台时不弹（界面里的设备列表和审计本来就看得见） */
function notifyPin(kind: 'paired' | 'locked', name: string): void {
  if (!Notification.isSupported()) return
  const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
  if (win?.isFocused()) return
  const n = new Notification({
    title: tm(kind === 'paired' ? 'errCore.phone.pinPairedTitle' : 'errCore.phone.pinLockedTitle'),
    body: tm(kind === 'paired' ? 'errCore.phone.pinPairedBody' : 'errCore.phone.pinLockedBody', { name: name || tm('errCore.phone.defaultName') })
  })
  n.on('click', () => { if (win && !win.isDestroyed()) { win.show(); win.focus() } })
  n.show()
}

const getState = (): PhoneState => state
/** 改状态的唯一入口。**落盘和推给界面绑在一起** ——
 *  分开写迟早出现「盘上变了界面没变」或者反过来。 */
function setState(next: PhoneState): void {
  state = next
  save(next)
  pushStatus()
}

function status(): PhoneStatus {
  const ep = endpoint()
  return {
    enabled: state.enabled,
    running: isRunning(),
    // 局域网口关着（没连局域网 / 网络给的是公网地址 / 换了网络还没人要用）时这两个地址都是 null，原因在 lanNote
    url: ep && ep.port ? `http://${ep.host}:${ep.port}` : null,
    // app 走的那个口。**起不来时是 null 而不是省略** —— 界面要能说
    // 「浏览器能用、app 连不上」，而不是把两件事糊成一个「没起来」
    secureUrl: ep && ep.securePort ? `https://${ep.host}:${ep.securePort}` : null,
    lanNote: lanNote(),
    /** 手机 app 要钉的指纹。没建过身份时不显示 —— 免得在界面上凭空
     *  造出一把还不存在的密钥 */
    pin: hasIdentity() ? getIdentity().identity.pin : null,
    tunnel: {
      enabled: state.tunnel.enabled,
      state: tunnelState,
      // **把服务器的原话带出来**（「凭证对不上」/「服务器满了」/「连不上」）——
      // 用户的下一步完全不同，糊成一个「连不上」等于什么都没说
      detail: tunnelDetail ?? null,
      host: state.tunnel.host || DEFAULT_TUNNEL.host,
      port: state.tunnel.port || DEFAULT_TUNNEL.port
    },
    code: state.pending?.code ?? null,
    codeAt: state.pending?.createdAt ?? null,
    claimingName: claimLive(state.pending, Date.now()) ? (state.pending.deviceName ?? tm('errCore.phone.defaultName')) : null,
    claimId: claimLive(state.pending, Date.now()) ? (state.pending.reqId ?? null) : null,
    remotePair: state.remotePair !== false,
    remoteAvailable: accountSignedIn(),
    sas: claimLive(state.pending, Date.now()) ? (state.pending.remote?.sas ?? null) : null,
    pairExpiresAt: state.pending ? state.pending.createdAt + (state.pending.ttlMs ?? PAIR_TTL_MS) : null,
    devices: state.devices.map((d: Device) => ({
      id: d.id,
      name: d.name,
      pairedAt: d.pairedAt,
      lastSeenAt: d.lastSeenAt
    })),
    audit: audit.recent(30),
    // 推送：开关、哪几台手机开了系统通知、此刻推不推得出去
    push: (() => {
      const p = push?.summary()
      return { enabled: p?.enabled ?? true, devices: p?.deviceIds ?? [], ready: p?.ready ?? 'no-tunnel' }
    })()
  }
}

function pushStatus(): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('phone:status', status())
  }
}

// ── 局域网口按需跟随（规矩和状态机都在 lanFollow.ts，护栏在 03b「手机服务的局域网口：按需跟随」）────────
// 这里只做接线：把真的网卡表、server.ts 的 openLan / closeLan、留痕、推状态交给跟随器，定时叫它一轮，把「有人要用」的信号转给它。
// **总开关关着、服务没起来时不叫它**——关着的时候后台不许把口打开（文件头第 1 道锁；server.ts 的 openLan 也会拒）。
// **换地址只走 closeLan → openLan，不走 stop → start**（那会连隧道专用口一起关，在外面的手机全断）。
/** 多久看一次网卡表。只在总开关开着时跑（startFollow / stopFollow），平时没有这个定时器。
 *  **去抖靠的就是这个间隔**（关口要连续两轮看到地址没了，也就是至少隔 5 秒的两次）。所以别再加「睡眠醒来马上算一轮」这类额外的轮次：
 *  刚醒来的一两秒 Wi-Fi 还没连回去、网卡上暂时没有地址，醒来算一轮、紧跟着定时又算一轮，就会把口关掉，等地址回来再开——
 *  每次开盖都白白断一次直连、留两条痕。醒来之后等定时那一轮自己来就够了 */
const FOLLOW_MS = 5_000
let followTimer: NodeJS.Timeout | null = null

const follower = createLanFollower({
  now: Date.now,
  look: () => {
    const listen = listenList().map((c) => c.address)
    // 一个能监听的都没有时才去数全部候选：用来分清「没连网」和「网络给的是公网地址」
    return { listen, all: listen.length ? listen.length : lanList().length }
  },
  bound: () => (isLanOpen() ? endpoint()?.host || null : null),
  opening: isLanOpening,
  open: openLan,
  close: closeLan,
  audit: (detail) => auditPair('lan', '-', detail),
  changed: pushStatus
})

/** 跟随器现在该不该动：总开关开着、服务起来了 */
const followActive = (): boolean => state.enabled && isRunning()

/** 局域网口没开的原因；开着（或服务没起）为 null。界面照它写一句话（PhonePanel） */
function lanNote(): LanNote | null {
  return followActive() ? follower.note() : null
}

/** 有人要用（已配对的手机经隧道来了 / 人在面板上要用）。这一下去开了就返回结果，没去开返回 null。
 *  `nets` / `device` 只有手机那条会给：它报的「我现在连着哪些私有网络」（跟随器据此只在对得上的地址上开；旧版 App 不报，为 null）和是哪台手机 */
function noteLanIntent(kind: 'phone' | 'panel', nets: Net[] | null = null, device = ''): Promise<OpenResult> | null {
  return followActive() ? follower.want(kind, nets, device) : null
}

/** 服务刚起来：让跟随器从头开始（局域网口这一刻没开着的话，它会记一个限时的「启动」理由），并开始定时看网卡表 */
function startFollow(): void {
  // 已经在跟了（服务在跑时又被叫了一次启动）：什么都别动。再 begin 一次会把它记着的上次地址、失败的账清掉，
  // 口此刻关着的话还会凭空多出一个「启动」理由——换到一个没人要用的新网络也会被开口
  if (followTimer) return
  follower.begin(isLanOpen())
  followTimer = setInterval(() => { if (followActive()) follower.tick() }, FOLLOW_MS)
  followTimer.unref()
}

/** 服务要关了：停掉定时，跟随器什么都不记得（上次的地址、谁要用过、失败的账） */
function stopFollow(): void {
  if (followTimer) clearInterval(followTimer)
  followTimer = null
  follower.end()
}

/** 手机连接码：验证记录 + 猜测计数落在 userData（凭证拦截名单里的应用数据目录，手机读不到） */
const pinGate = createPinGate({ file: path.join(app.getPath('userData'), 'phone-pin.json') })
const pinPair = createPinPairing({ gate: pinGate })

const hooks = {
  /** 团队房间 /room/*（server.ts 只转发，逻辑在 room/） */
  room: { handle: roomHandle },
  getState,
  setState,
  /** 推送登记 / 注销 / 手机自己拉到的提醒算送到（push 在 registerPhoneHandlers 里建；没建好之前当作不支持） */
  push: {
    register: (deviceId: string, args: Record<string, unknown>) => push?.register(deviceId, args) ?? ({ ok: false } as const),
    unregister: (deviceId: string) => push?.unregister(deviceId),
    noteDelivered: (deviceId: string, keys: string[]) => push?.noteDelivered(deviceId, keys)
  },
  /** 有手机扫了码 / 有新留痕 → 推一次状态，界面跟着更新（全局弹窗跟着出来）。
   *  **不在这里自动 approve** —— 那道人工确认是第 3 道锁的全部意义。（设了手机连接码时，同账号手机输对码走 pin.mint，是另一条路，不经过这里。） */
  onClaim: () => { pushStatus(); notifyClaim() },
  /** 一台已配对的手机经隧道来了（server.ts 验过令牌才调）：算一次「有人要用」，局域网口关着就在当前网络上开——
   *  它报了自己连着哪些网络的话，只在对得上的那个地址上开 */
  onTunnelDevice: (device: string, nets: Net[] | null) => { void noteLanIntent('phone', nets, device) },
  /** 哪个口的端口有了变化：告诉跟随器局域网口现在开在哪、推一次状态、重新看隧道该不该跑（隧道专用口的端口这时才知道） */
  onPorts: () => {
    const ep = endpoint()
    if (isLanOpen() && ep?.host) follower.opened(ep.host)
    syncTunnel()
    pushStatus()
  },
  remotePairAllowed: (): boolean => state.remotePair !== false && accountSignedIn(),
  verifyTicket: (h: string) => verifyPairTicket(h),
  /** 身份是**懒建**的：第一次起 TLS 口时才生成密钥。
   *  没开过这个功能的人磁盘上不该有私钥（identityStore.ts 文件头） */
  getIdentity,
  pin: {
    status: () => pinGate.status(),
    params: () => pinPair.params(),
    start: (a: Parameters<typeof pinPair.start>[0]) => {
      const wasLocked = pinGate.status().lockedMs > 0
      const r = pinPair.start(a)
      // 这一次 start 之后刚好被锁上（不管 shareP 合不合格）：发一条通知；锁着时的后续请求不重复发
      if (!wasLocked && pinGate.status().lockedMs > 0) notifyPin('locked', a.name)
      return r
    },
    finish: (claim: unknown, confirmP: unknown) => pinPair.finish(claim, confirmP),
    /** 通过之后签发这台手机自己的凭证：明文 token 随响应交给手机，系统里只留哈希 */
    mint: (name: string): string => {
      const token = crypto.randomBytes(32).toString('base64url')
      const hash = crypto.createHash('sha256').update(token).digest('hex')
      const r = addDevice(state, { id: crypto.randomUUID(), tokenHash: hash, name }, Date.now())
      setState(r.state)
      notifyPin('paired', r.device.name)
      return token
    }
  }
}

function startServer(): { ok: boolean; error?: string } {
  const r = start(hooks)
  // 启动本来就会在当前网络上开局域网口。这一下还没开成的（listen 是异步的；也可能此刻根本没有能监听的地址——
  // 开机时应用先于 Wi-Fi 起来），跟随器会记一个限时的「启动」理由，在那段时间里补上（lanFollow.ts 的 START_TTL_MS）
  startFollow()
  // **等一拍再拉隧道。** listen 是异步的，隧道专用口的端口号要等回调才有 ——
  // 立刻问 endpoint() 拿到的 tunnelPort 是 0，隧道会被判成「不该跑」。端口出来时 onPorts 还会再叫一次，这里留着兜底
  setTimeout(syncTunnel, 100)
  pushStatus()
  return r
}

export function registerPhoneHandlers(): void {
  state = load()
  registerPhoneQueryReply()
  registerRoomHandlers({
    getPhoneState: getState,
    getIdentity: () => getIdentity(),
    tunnelOnline: () => tunnelState === 'online',
    hub: () => ({ host: state.tunnel.host || DEFAULT_TUNNEL.host, port: state.tunnel.port || DEFAULT_TUNNEL.port, ...verifyTunnelCa() })
  })

  // 推送：每 4 秒看一眼（没有手机登记、隧道服务器不支持时立刻返回，不去算动态）
  push = createPushService({
    file: path.join(app.getPath('userData'), 'phone-push.json'),
    devices: () => state.devices,
    tunnel: () => tunnel,
    notices: () => currentNotices(),
    log: (m) => console.log('[phone/push] ' + m),
    // 每轮的决定只在验收实例里打（正式运行每 4 秒一行太吵）
    ...(process.env.EAS_VERIFY === '1' && !app.isPackaged ? { trace: (m: string) => console.log('[phone/push] ' + m) } : {})
  })
  push.start()

  // 订阅口子：权益变了（刚订阅 / 续费 / 到期 / 额度刷新）→ 重新判断该不该连，并把新令牌发给隧道服务器。
  // 现在没有任何地方会触发它；以后订阅状态变化时调 notifyRelayEntitlementChanged() 就行
  onRelayEntitlementChanged(() => {
    syncTunnel()
    tunnel?.refreshEntitlement()
  })

  // **只有 enabled 才起服务。** 见文件头第 1 道锁。
  if (state.enabled) {
    const r = startServer()
    if (!r.ok) console.log('[phone] 开着但没起来：' + r.error)
  }

  guardedHandle('phone:status', () => status())

  guardedHandle('phone:enable', (_e, on: boolean) => {
    setState(setEnabled(state, on))
    if (on) {
      const r = startServer()
      syncAccountDevice()   // 已登录 SPB 认证 → 本机进「我的电脑」目录（没登录什么都不做）
      return r
    }
    stopFollow() // 先停跟随：关着的时候后台不许把局域网口重新打开
    stop()
    syncTunnel() // 总开关关了，隧道也得跟着收 —— 不收的话外面还连得进来
    pushStatus()
    return { ok: true }
  })

  /** 生成一张新配对码。每次调用都换一张 —— 「刷新」按钮走的也是这个。 */
  guardedHandle('phone:newCode', () => {
    if (!isRunning()) return { ok: false, error: tm('errCore.phone.notRunning') }
    // 配对码是给同一个局域网里的手机用的（扫码 / 手输都连局域网口；在外面绑定走的是另一条路）：口没开就别发一张没法用的码
    if (!isLanOpen()) return { ok: false, error: tm('errCore.phone.noLan') }
    // 6 位大写字母数字，去掉容易看错的 0/O/1/I/L。二维码里带的是完整 URL，
    // 这个码只在「手输」和日志里露面，可读性比熵更重要（它只活 60 秒）。
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
    const code = Array.from(crypto.randomBytes(6))
      .map((b) => alphabet[b % alphabet.length])
      .join('')
    setState({ ...state, pending: { code, createdAt: Date.now(), claimed: false } })
    return { ok: true, code }
  })

  /** 人在电脑上点了「允许」。**明文 token 只在这一刻存在**：
   *  存哈希进设备表，明文交给 server 等手机来取一次，之后系统里再也没有。 */
  guardedHandle('phone:approve', (_e, reqId: unknown) => {
    const token = crypto.randomBytes(32).toString('base64url')
    const hash = crypto.createHash('sha256').update(token).digest('hex')
    // reqId = 弹窗上显示的那一单的身份；这一单已被换掉就不放行（见 pairing.ts approve）
    const r = approve(state, { id: crypto.randomUUID(), tokenHash: hash }, Date.now(), typeof reqId === 'string' ? reqId : undefined)
    if (!r.ok) return { ok: false, error: r.reason }
    setState(r.state)
    setIssuedToken(token)
    auditPair('pair-approve', r.device.name, 'approved', 'allowed')
    return { ok: true, name: r.device.name }
  })

  guardedHandle('phone:rejectPair', (_e, reqId: unknown) => {
    // 拒绝的也必须是你看到的那一单：别人的请求在你点之前换进来了，你点的「拒绝」不该替它做决定
    if (state.pending?.claimed && !sameRequest(state.pending, reqId)) return { ok: false }
    if (state.pending?.claimed) auditPair('pair-reject', state.pending.deviceName ?? '', 'rejected', 'denied')
    setState(cancelPair(state))
    return { ok: true }
  })

  // ── 手机连接码（设置 › 手机连接）：只在电脑前、用户自己操作 ──
  guardedHandle('phone:pinStatus', () => pinGate.status())
  guardedHandle('phone:pinSet', (_e, pin: unknown, alsoSignOut?: unknown) => {
    const r = pinGate.set(pin)
    if (!r.ok) return r
    pinPair.reset() // 进行中的一单作废
    if (alsoSignOut === true) { setState({ ...state, devices: [], pending: null }) }
    auditPair('pin-set', '-', alsoSignOut === true ? 'set+signout-all' : 'set', 'allowed')
    return { ok: true }
  })
  guardedHandle('phone:pinClear', () => {
    pinGate.clear()
    pinPair.reset()
    auditPair('pin-clear', '-', 'cleared', 'allowed')
    return { ok: true }
  })

  /** 在外面绑定的开关（A3，默认开） */
  guardedHandle('phone:setRemotePair', (_e, on: unknown) => {
    setState({ ...state, remotePair: on === true })
    return { ok: true }
  })

  guardedHandle('phone:revoke', (_e, deviceId: string) => {
    setState(revoke(state, deviceId))
    push?.unregister(deviceId) // 解除配对 = 它的推送令牌与钥匙一起删
    dropAssetTickets(deviceId) // 它浏览器里那张 /asset 票也当场作废，否则还能再读 12 小时图片
    return { ok: true }
  })

  /** 「向手机推送提醒」开关（2026-10-21，默认开；手机要自己打开系统通知才会来登记） */
  guardedHandle('phone:setPush', (_e, on: unknown) => {
    push?.setEnabled(on === true)
    pushStatus()
    return { ok: true }
  })

  guardedHandle('phone:restart', async () => {
    if (!state.enabled) return { ok: false, error: tm('errCore.phone.notEnabled') }
    if (!isRunning()) return startServer()
    closeLan()
    const r = await noteLanIntent('panel')
    pushStatus()
    return r === 'failed' ? { ok: false, error: tm('errCore.phone.lanOpenFailed') } : { ok: true }
  })

  /** 用户打开了「手机连接」这一页、或点了「在当前网络上打开」：人在电脑前、要用它。局域网口关着的话在当前网络上打开（跟随器的 'panel'）。
   *  总开关关着时什么都不做——这不是替用户开功能的入口。
   *  去开了、没开成要说出来（界面把这句话显示在开关下面）；这一下没去开（已经开着、正在开、当前网络开不了）不算错，界面上那一块自己会写原因 */
  guardedHandle('phone:wantLan', async () => {
    if (!state.enabled) return { ok: false }
    const r = await noteLanIntent('panel')
    return r === 'failed' ? { ok: false, error: tm('errCore.phone.lanOpenFailed') } : { ok: true }
  })

  /** 隧道开关 / 换隧道服务器。 */
  guardedHandle('phone:setTunnel', (_e, t: Partial<TunnelPrefs>) => {
    // **合并而不是替换。** 只传 {enabled:false} 来关隧道时，
    // 替换会把用户自定义的服务器地址一起抹掉 —— 再打开就悄悄连回默认那台了
    setState(setTunnel(state, { ...state.tunnel, ...t }))
    // 换服务器要重连 —— 光改设置不重连的话，界面显示新地址而实际还连着旧的
    tunnel?.stop()
    tunnel = null
    syncTunnel()
    return { ok: true }
  })

  /** 换一个 TLS 身份。**已配对的手机会全部失效** —— 指纹变了，
   *  它们钉的是旧的那把。所以这个动作要在界面上说清后果、要用户确认。
   *  用途：怀疑私钥泄漏，或者想把所有已授权的手机一次性断干净。 */
  guardedHandle('phone:resetIdentity', () => {
    const before = hasIdentity() ? getIdentity().deviceId : undefined
    resetIdentity()
    syncAccountDevice(before)   // 换了 deviceId：目录里旧的那行换成新的
    // 证书换了，正在跑的 TLS 口还拿着旧的 —— 必须重起，否则「重置了但
    // 手机还能用旧指纹连上」，那就等于没重置。
    // 隧道也要重起：它挂在中转服务器上用的门牌号和凭证都出自旧身份，接的本机端口也是旧的那个
    // 正在进行的配对一起作废：二维码里带的是旧身份的指纹，而且 stop() 会清掉「这张码归谁」的记录——码还留着的话，
    // 它剩下的那点有效期里就没有主人了，谁都能拿它来提交
    if (state.pending) setState(cancelPair(state))
    if (state.enabled) {
      tunnel?.stop()
      tunnel = null
      stopFollow()
      stop()
      startServer()
    }
    pushStatus()
    return { ok: true }
  })

  /** 清空留痕。**不自动清** —— 这份东西什么时候不要了由人决定。 */
  guardedHandle('phone:clearAudit', () => {
    audit.clear()
    pushStatus()
    return { ok: true }
  })
}

app.on('will-quit', () => {
  stopFollow()
  tunnel?.stop()
  stop()
})
