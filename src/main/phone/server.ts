// 手机端的 HTTP 服务。**只在局域网上监听，绝不绑 0.0.0.0。**
//
// 链路：手机 ──HTTP──▸ 这里 ──IPC──▸ 渲染进程 store（照 mcpBridge 的 invokeRenderer）
//
// 为什么在主进程：渲染层关了它还得在（手机不该因为你切了个视图就连不上）、
// 要拿网卡地址、读文件要过 fsGuard——这三样都在主进程。
// 但**画布状态不搬过来**：那在渲染层的 zustand 里，搬过来就是两份真相。
//
// ── 风险等级：**已经不是「只读」了**，别照第一步的结论估 ──────────────
// 这段原先写的是「明文 HTTP、只在局域网、只有读，最坏情况是同一个 Wi-Fi 下拿到
// token 的人能看你 Frame 里的文件，比被远程操控轻一个数量级」。**那是 READ_ONLY
// 还为 true 时的结论**，2026-08-29 放开写之后就不成立了，留着会让人低估。
//
// 现在的准确说法：明文 HTTP、只在局域网（这两条没变），但**读写都有** ——
// 拿到 token 的人除了看文件，还能新建对话节点、给会话发消息，
// 而首条消息会顺带把 CLI 进程拉起来。写路径在明文口和 TLS 口上同样可达
// （两个监听共用同一个 onRequest）。
//
// 护栏不在「只读」这一条上，而是四层，改手机相关代码时四层都得在：
//   ① 设备必须先配过对（配对那步有人工确认，pairing.ts）
//   ② 动作白名单 isAllowed（pairing.ts，默认拒；新增动作要进 ACTIONS，
//      写动作还要进 WRITE_ACTIONS）
//   ③ 每一次请求都留痕，读也记（audit.ts，记在业务分支之前）
//   ④ 写动作的具体边界只在渲染层 provider 判一次，别在这里重复判
// 手机页面上那行「局域网明文连接」仍然要留着。TLS 是隧道那条路的事。
import { currentLangValue, tm } from '../../shared/i18n/current.ts'
import { phoneZh } from '../../shared/i18n/dict/phone.zh.ts'
import { phoneEn } from '../../shared/i18n/dict/phone.en.ts'
import { localizeExecLabelWith } from '../../shared/execLabel.ts'
import { guardedOn } from '../ipcGuard'
import { app, BrowserWindow } from 'electron'
import { createHash } from 'crypto'
import crypto from 'crypto'
import fs from 'fs'
import http from 'http'
import https from 'https'
import zlib from 'zlib'
import { etagOf, notModified, shouldGzip } from './httpCache.ts'
import { cacheHeadersFor, fileEtag, type AssetTarget } from './assetRoute.ts'
import { serveAsset } from './assetServe.ts'
import { chatCodeDiff, listChatCode, type ChatCodeDeps } from './chatCode.ts'
import { chatCrew, chatPlan } from './chatProgress.ts'
import { chatPlugins, chatTerm, type ChatDock } from './chatTools.ts'
import { loadProjects } from '../projects/projects.ts'
import type { T } from '../../shared/i18n/index.ts'
import { planCards } from '../executionPlan/executionPlanCardIpc.ts'
import { crewTraceOf } from '../agentChat/sessionStores.ts'
import { createHandles, listChatAssets, openHandle, type ChatAssetsDeps } from './chatAssets.ts'
import { findUserImage } from './userImages.ts'
import { conversationAssets } from '../chatHistory/conversationAssetsIpc'
import type { AssetScope } from '../../shared/assetTransfer.ts'
import { newTicketStore, issueTicket, deviceOfTicket, revokeTicketsFor, setCookieLine, ticketFromCookie } from './assetTicket.ts'
import { tunnelVerdict } from './media.ts'
import os from 'os'
import path from 'path'

import { guardChatImageFile, guardDir, guardPath } from '../fileAccess/fsGuard'
import { mainWindow } from '../island/island'
import * as audit from './audit'
import {
  answerCardExternal,
  approveExternal,
  phoneApprovalOf,
  enqueueExternal,
  isSessionBusy,
  noteExternalFirstMessage,
  phoneCanAttach,
  phoneSetParamsExternal,
  readPhoneCfg,
  readPhoneParams,
  readPhoneParamsFor,
  queueCancelExternal,
  queueForceExternal,
  queueResumeExternal,
  queueSteerExternal,
  readCardStates,
  readChatNotice,
  readPartial,
  readPhoneQueue,
  readStreaming,
  readActivity,
  readAwaiting,
  listSessionBriefs,
  planCardNodeClaim,
  planCardSessionForHost,
  readChatView,
  readCompletedChatReplySeq,
  readTranscript,
  sessionOwnerOf,
  agentSessionTurnInFlight,
  stopExternal,
  syncReturnedForPhone, hasReturnedForPhone
} from '../agentChat/session'
import { firstMessageRefusal, isQueueAction, QUEUE_OP_KEY, queueErrorReply, runQueueAction, sendReplyOf } from './queueAction'
import { botCardRefusal, botChatReplyOf, botReplyOf, createBotJobs } from './botAction.ts'
import { BRANDS_MAX, parseBrandIds, parseSendParams, parseSetParams, parseTarget, paramsErrorReply } from './paramsAction'
import { pendingCardOf } from '../chatCards'
import { toPhoneEntries } from './cards'
import type { PhoneViewDeps } from './chatView'
import { mergedFor } from './mergedTurns'
import { createChatSync } from './chatSync'
import { changedReply, readyReplyOf, statusDeliveredKeys, waitReadArgs } from './chatDelivery.ts'
import { phoneChatWake } from './chatWake.ts'
import { chatReply, chatTargetOf, wantsTeam, createPluginsLite, detailBody, findChatImage, findExec, returnedFor, type ChatTarget } from './chatAction'
import { chatImageStore } from '../chatImages/chatImages'
import { thumbOfFile } from './thumb'
import { chatImageName } from '../../shared/chatImages'
import { PHONE_UPLOAD } from '../../shared/attachments'
import { getAttachmentService, stagingRoot } from '../attachments/runtime'
import { createUploads, phoneSendParts } from './upload'

/** 手机上传附件的半截文件放这里：**系统临时目录**（macOS / Windows 上是每个用户自己的），不能放应用数据目录（暂存区把整个应用数据目录当拒收区）。
 *  收齐的按路径交给暂存区；cwd 给一个不存在的路径，保证永远拷进暂存、不会被当成「会话目录里的文件原地引用」
 *  （会话 cwd 万一就是临时目录，原地引用的那份会在下一行被删掉） */
const uploadTmp = path.join(os.tmpdir(), 'eas-phone-upload')
const uploads = createUploads({
  tmpRoot: uploadTmp,
  stage: async (key, file) => (await getAttachmentService().stage({ key, cwd: path.join(uploadTmp, '.never-a-cwd'), origin: 'phone', items: [{ path: file }] })).results[0],
  // 每个对话的暂存总量上限（第二轮审查 H2）：传完的不再算「在传」，没有这道一段对话能一直往里塞 24MB
  keyBytes: (key) => getAttachmentService().keyBytes(key)
})
// 没再续传的半截上传每分钟清一次（原来只在下一块到来时顺手清，手机断了就一直留着）
setInterval(() => uploads.sweep(), 60_000).unref()
import { localizePlugin } from '../plugins/pluginManifest.ts'
import { onPluginChanged } from '../plugins/pluginChangeHub.ts'
import { listPlugins } from '../plugins/plugins'
import type { Turn } from '../../shared/chatReduce.ts'
import { enrichStatus, plainLine, type EnrichDeps, type PhoneNotice, type StatusView } from './status'
import { deltaBody } from './transcriptDelta'
import { readTermTail } from '../pty'
import { createClaimSlot } from './pairClaim'
import { listenPreferred } from './listen'
import { readHistoryForPhone, readSummariesForPhone } from '../chatHistory/agentHistory'
import { attachSummaries, historyKeysOf, lookupSummaries } from './summaries.ts'
import { mergeForPhone } from './history'
import { lanCandidates, listenCandidates, pickListen, type LanCandidate } from './lan'
import type { OpenResult } from './lanFollow'
import { NET_HINT_HEADER, parseNetHint, type Net } from './netHint'
import type { DeviceIdentity } from './identityStore'
import { findDevice, isAllowed, pairExpired, touch, type PhoneState } from './pairing'
import { PHONE_MAX_TEXT, PHONE_MAX_HTML, PHONE_MAX_IMAGE, PHONE_MAX_VIDEO_STREAMS, PHONE_VIDEO_TUNNEL_MAX, PHONE_IMAGE_TUNNEL_MAX, PHONE_MAX_PDF, PHONE_PDF_TUNNEL_MAX } from '../../shared/phoneLimits'
import { readChunk } from './fileChunk'
import { serveMedia } from './mediaServe'
import { phoneJson } from './phoneJson'
import { phoneFault } from './verifyFault'
import { phoneRefuse, phoneRefuseExecPath, scrubApprovalDetail } from './fileRefuse'
import { handlePhoneWiki } from './wikiRead'
import { ASST_ACTIONS, handleAsstChat } from './asstChat'
import { MEM_ACTIONS, handleAsstMemory } from './asstMemory'
import { REMIND_ACTIONS, handleAsstRemind } from './asstRemind'
import { REPORT_ACTIONS, handleAsstReports } from './asstReports'
import { PANEL_ACTIONS, createPanelTickets } from './panelTickets.ts'
import { phoneMobilePanels } from '../../shared/phonePanel.ts'
import { JSONRPC_METHOD_NOT_FOUND } from '../../shared/pluginProtocol.ts'
import { phonePanelClose, phonePanelDataLookup, phonePanelDoc, phonePanelMarkSent, phonePanelOpen, phonePanelPoll, phonePanelRpc, phonePanelSendGate, phonePanelChatOpenGate, phonePanelPayAuth } from '../plugins/pluginHost.ts'
import { PHONE_PANEL_DATA_PREFIX, panelDataImmutable, phonePanelDataPath } from '../../shared/panelDataUrl.ts'
import { resolvePanelDataFile } from '../plugins/panelDataFile.ts'
import { panelCspWithOrigin } from '../plugins/panelHtml.ts'
import { chatSendFinalText, chatSendGapOk, chatSendTextOf } from '../../shared/panelHostActions.ts'
import { projectRootOf } from '../../shared/roleWorktree.ts'
import { spendAuth } from '../secrets/spendAuthIpc.ts'
import { GRANT_MINUTES } from '../secrets/spendAuth.ts'
import { listScheduleReports, markReportsSeen } from '../assistant/scheduleReports'
import { resolveAssistantFile } from '../assistant/files'
import { phoneReminderAct, phoneReminderTasks } from '../schedule/service'
import { buildOverview } from '../assistant/overview'
import { broadcastAssistantChanged, broadcastReportsChanged } from '../assistant/ipc'
import { vetMentions } from './asstMention'
import type { MentionChat } from '../../shared/assistantMention'
import { listAgentHistory } from '../chatHistory/agentHistory'
import { assistantRoot, getMemoryStore, getSendService } from '../assistant/service'
import { readBases as readWikiBases } from '../wiki/paths'
import { applicationHome } from '../appHome'
import { buildPhoneQuota } from '../../shared/phoneQuota.ts'
import { getQuotaSnapshot } from '../quotaStore.ts'
import { hardenServer, serverOptions, LAN_LIMITS, TUNNEL_LIMITS, TLS_HANDSHAKE_TIMEOUT_MS } from './serverLimits.ts'
import { currentSessionId } from '../agentChat/switchAgent.ts'
import { botSessionConversation, botSessionOf } from '../agentChat/botSession.ts'
import { botTaskId, parseBotTaskId, type BotConversationKey } from '../../shared/botConversation.ts'
import { phoneBotCrew } from '../projectBot/native.ts'
import { offCanvasScope, withBotCrew } from './offCanvas.ts'

/** 三个上限的数值与依据见 shared/phoneLimits.ts（只有那一处）。
 *  文档超了截断并明说——不静默截；HTML / 图片超了就拒、不截断（截一半的 HTML 是坏页面）。 */
const MAX_TEXT = PHONE_MAX_TEXT
const MAX_HTML = PHONE_MAX_HTML
const MAX_IMAGE = PHONE_MAX_IMAGE
/** 问渲染层要数据的超时。都是纯 store 计算，5 秒绰绰有余；
 *  这条链路上没有「等人点确认」的动作，不需要 mcpBridge 那套长超时清单。 */
const QUERY_TIMEOUT_MS = 5000
/** 只读档。**2026-08-29 关掉了** —— 用户要求手机端能在没有对话的项目里新建会话。
 *
 *  ⚠️ 这里原先写着放开写的前提是「每个写请求逐次经过电脑上的人工确认（request.ts）」
 *  ＋「每一次请求都留痕（audit.ts）」，并说「两样缺一样都不该设成 false」。
 *  **实际只有后一样。** 逐次人工确认那道闸是用户点名要拆的 —— 它假设你够得着电脑，
 *  而这功能就是为够不着电脑时用的；request.ts 从来没建出来，那句话指向一个不存在的文件。
 *  真正在起作用的护栏见文件头那四层（配对 / 动作白名单 / 留痕 / 渲染层 provider 边界）。 */
const READ_ONLY = false

// **两个监听，不是一个。** 它们服务的对象和安全属性都不一样：
//
//   plain  明文 HTTP   给**浏览器**（同一个 Wi-Fi 下扫码即用，零安装）
//   secure TLS         给 **app**（钉死本机证书指纹；隧道也接到这个口上）
//
// 为什么不把浏览器那条也升成 HTTPS：自签证书在手机浏览器上是一整页红色警告，
// 而浏览器**没有办法钉证书**（HPKP 早已从各家移除，JS 也拿不到对方证书）——
// 强行上 TLS 只会训练用户点「继续访问」，比明文更糟。
// 浏览器那条就诚实地保持明文 + 界面上写清楚「局域网明文连接」。
//
// ── 局域网这两个口和隧道专用口**分开起停**（2026-11-27，按需跟随）─────────────
// 原来三个口同生共死：start() 一起起、stop() 一起关。电脑换了网络，局域网两个口要换地址，隧道那个口不该跟着动——
// 它只听 127.0.0.1，和电脑在哪个网络无关，而且关它会让在外面的手机全断（隧道客户端启动时就记死了它的端口）。
// 现在：start() / stop() 管整个服务（隧道专用口 + 状态）；openLan() / closeLan() 只管局域网这两个口。
// **换地址只许走 closeLan → openLan，别走 stop → start**：stop 会顺手关隧道专用口、作废正在进行的配对、清限流计数。
// 什么时候开、开在哪，由 lanFollow.ts 判、index.ts 调。
let plain: http.Server | null = null
let secure: https.Server | null = null
let boundHost = ''
let boundPort = 0
/** TLS 那个口的端口。0 = 没起来 */
let securePort = 0
/** 服务起来了没有（start 之后、stop 之前）。局域网两个口开没开另看 isLanOpen()。
 *  `plain` 不为空而 `boundPort` 还是 0 = 正在开（listen 是异步的），这期间不会发起第二次 */
let started = false
/** 每次 openLan / closeLan 加一。异步回调回来时对不上，说明这期间已经被关掉或重开，那次的结果作废 */
let lanGen = 0
/** 正在开的那一次怎么出结果（openLan 里的 settle）。closeLan 用它把还没出结果的那一次按「被取消」结掉——
 *  被关掉的口不一定还会有回调回来，不结掉的话等结果的人（界面上的按钮）会一直等下去 */
let openSettle: ((r: OpenResult) => void) | null = null
/** 在等「正在开的那一次两个口都有结果」的人（lanSettled）。每次 openLan 换一张新的名单，只由那一次自己放走 */
let openWaiters: Array<() => void> = []
/** **第三个监听：只给隧道。** 127.0.0.1 随机端口、同一张证书。隧道客户端（tunnelClient）把从 hub 来的连接接到这里，
 *  于是服务端**天然知道这个请求来自隧道**（A3：隧道上只许凭票绑定、不许输配对码）。
 *  原来隧道接的是 secure 那个口，和局域网的 app 连接混在一起分不出来 */
let tunnelTls: https.Server | null = null
let tunnelPort = 0
/** 在外面绑定的限流记录（时间戳） */
let remoteHits: number[] = []
/** 连接码配对里 params / finish 的限流记录（比 start 宽，见 pakeRoutes.ts） */
let pakeLightHits: number[] = []
let seq = 1
const pending = new Map<number, (r: unknown) => void>()

/** 拿状态 / 存状态由 index.ts 注入 —— server 不自己碰 store，
 *  否则「谁是状态的唯一持有者」就有两个答案了。 */
interface Hooks {
  getState: () => PhoneState
  setState: (s: PhoneState) => void
  /** 有手机扫了码，去弹「允许吗」。返回不等人 —— 手机那边自己轮询 /pair/wait */
  onClaim: () => void
  /** 这台电脑的 TLS 身份。**懒取** —— 只有真要起 HTTPS 时才会建密钥，
   *  没开过这个功能的人磁盘上不该有私钥（identityStore.ts 文件头） */
  getIdentity: () => DeviceIdentity
  /** 在外面绑定（A3）此刻允不允许：开关开着 + 这台电脑登录了 SPB 认证 */
  remotePairAllowed: () => boolean
  /** 用这台电脑自己的登录去账号服务核对凭票（同账号才查得到），查到即用掉 */
  verifyTicket: (ticketHash: string) => Promise<{ ok: true; phoneName: string } | { ok: false; reason: string }>
  /** 手机连接码（SPAKE2+，2026-10-17）：设了码才有这套；全部在 index.ts 里接 pinGate / pinPair */
  pin: {
    status: () => { configured: boolean; lockedMs: number }
    params: () => import('./pinPair').ParamsResult
    start: (a: { shareP: unknown; phoneNonce: string; desktopNonce: string; certPin: string; name: string }) => import('./pinPair').StartResult
    finish: (claim: unknown, confirmP: unknown) => import('./pinPair').FinishResult
    /** 通过之后签发这台手机的独立凭证（明文 token 只在这一刻存在，随响应交给手机） */
    mint: (name: string) => string
  }
  /** 推送（2026-10-21，phone/push.ts）：登记 / 注销 / 手机自己拉到的提醒算送到 */
  push?: Pick<import('./push').PushService, 'register' | 'unregister' | 'noteDelivered'>
  /** 团队房间（房主侧 /room/*）。由 index.ts 注入；server 不 import room/*，保持领地边界 */
  room?: { handle(req: { method: string; url: string; authorization?: string; body: string; via: 'lan' | 'tunnel' }): Promise<{ code: number; body: unknown }> }
  /** 一台**已配对**的手机经隧道来了（令牌已经验过）。index.ts 据此在当前网络上打开局域网口（lanFollow.ts：按需跟随）。
   *  `device` = 是哪台（跟随器按它分开记）；`nets` = 这台手机在这个请求上报的「我现在连着哪些私有网络」（netHint.ts），旧版 App 不报，为 null */
  onTunnelDevice?: (device: string, nets: Net[] | null) => void
  /** 局域网口 / 隧道专用口的端口有变化（开了、关了、起来了）：index.ts 推一次状态、重新看隧道该不该跑 */
  onPorts?: () => void
}
let hooks: Hooks | null = null

/** 本机网卡表。**验收实例**（EAS_VERIFY=1、未打包）可以用 EAS_VERIFY_LAN_IFACES 指一个 JSON 文件喂假的网卡表，
 *  用来模拟「电脑换了网络」。喂进来的照样过 lan.ts 的筛选；它只影响「去哪个地址上开」，
 *  开不开得成仍取决于这台机器上真有没有那个地址。**别改成直接指定监听地址的入口**——那等于给验收构建留了一个绑任意地址的口子 */
function netIfaces(): NodeJS.Dict<os.NetworkInterfaceInfo[]> {
  const f = process.env.EAS_VERIFY === '1' && !app.isPackaged ? process.env.EAS_VERIFY_LAN_IFACES : undefined
  if (f) {
    try { return JSON.parse(fs.readFileSync(f, 'utf8')) as NodeJS.Dict<os.NetworkInterfaceInfo[]> } catch { /* 读不到就用真的 */ }
  }
  return os.networkInterfaces()
}

/** 手机服务该开在哪个地址上：筛过的候选里**私有地址**的第一个；没有（没连网、或网络给的是公网地址）返回 null。
 *  挑法见 lan.ts —— **不是「取第一个非回环 IPv4」**，那会在装了 VPN/Docker 的机器上挑中隧道地址，手机就连不上了。 */
export function lanAddress(): string | null {
  return pickListen(netIfaces())
}

/** 所有候选（公网地址也在里面），给界面和排查用。**不是**「能在上面监听的」——那是 listenList */
export function lanList(): LanCandidate[] {
  return lanCandidates(netIfaces())
}

/** 能在上面监听的地址：候选里只留私有地址（lan.ts 的 listenCandidates）。openLan 只认这张表里的 */
export function listenList(): LanCandidate[] {
  return listenCandidates(netIfaces())
}

const sha256 = (s: string): string => crypto.createHash('sha256').update(s).digest('hex')

/** 扫码打开页面的请求带着配对码（`?c=`）：码对、这一单还有效，就把这张码记到这个来源名下（pairClaim.ts 文件头）。
 *  **只记归属，不回答码对不对、也不计错**——带着错码来打开页面什么都不发生（输错只在提交配对时算）。 */
function ownCodeIfShown(req: http.IncomingMessage, st: PhoneState): void {
  const p = st.pending
  if (!p || p.remote || !p.code || pairExpired(p, Date.now())) return
  let c: string | null = null
  try { c = new URL(req.url ?? '/', 'http://x').searchParams.get('c') } catch { return }
  if (c && c.toUpperCase() === p.code) claims.present(p.code, req.socket.remoteAddress)
}

/** 手机页面本体的位置。打包后在 resources/phone，开发时在仓库里。
 *  `name` 只由本文件写死的两个常量传入（index.html / panel.html），**不接受任何请求参数** —— 这里没有路径拼接的口子。 */
const pageFile = (name = 'index.html'): string =>
  app.isPackaged
    ? path.join(process.resourcesPath, 'phone', name)
    : path.join(app.getAppPath(), 'resources', 'phone', name)

/** 问渲染层要数据。照 mcpBridge.invokeRenderer 的做法，但简单得多：
 *  这里的动作全是纯 store 计算，没有会阻塞等人的那一类。 */
export function queryRenderer(action: string, args: unknown, timeoutMs = QUERY_TIMEOUT_MS): Promise<unknown> {
  const win = mainWindow()
  // 必须是主窗口 —— 灵动岛也是 BrowserWindow，但它的 preload 里没有这个监听，
  // 挑到它这次调用只会一直等到超时。mcpBridge 顶部记过同一个坑。
  if (!win) return Promise.reject(new Error('renderer-not-ready'))
  const id = seq++
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error('renderer-timeout'))
    }, timeoutMs)
    pending.set(id, (r) => {
      clearTimeout(timer)
      resolve(r)
    })
    win.webContents.send('phone:query', { id, action, args })
  })
}

export function registerPhoneQueryReply(): void {
  guardedOn('phone:query:reply', (_e, id: number, data: unknown) => {
    const fn = pending.get(id)
    pending.delete(id)
    fn?.(data)
  })
}

interface Res {
  code: number
  body: unknown
  /** 只给 `body.__html` 那条出口用的额外响应头（手机面板文档的 CSP 等，见 GET /panel/doc）。JSON 回包不看它 */
  headers?: Record<string, string>
  /** 304 这类不带正文的回包（2026-11-13）：头照发，body 一个字节不写 */
  noBody?: boolean
}

/** `/asset` 的 cookie 票仓（2026-11-13）：**只在内存里**，电脑重启即失效 —— 页面下次调 /api 会自动拿到新的。
 *  为什么不复用配对令牌：`<img src>` 带不了 Authorization 头，必须有个浏览器会自动带上的凭证；
 *  而把令牌本身放进 cookie 等于多开一处它的副本。见 assetTicket.ts 的头注。 */
const assetTickets = newTicketStore()
/** 手机「新建 Bot」正在办 / 刚办成的（按设备 + 请求号） */
const chatJobs = createBotJobs<{ code: number; body: unknown }>(20_000, (r) => r.code === 200)
const botJobs = createBotJobs<ReturnType<typeof botReplyOf>>(2500, (r) => r.code === 200)
const botSays = createBotJobs<ReturnType<typeof botChatReplyOf>>(2500, (r) => r.code === 200)
/** 这一次请求要额外带回去的响应头（目前只有 `/asset` 的 cookie 票）。
 *  **按请求对象挂，不是模块级变量** —— 并发请求各算各的，不会串。WeakMap 让请求对象回收时自己消失。 */
const extraResHeaders = new WeakMap<http.IncomingMessage, Record<string, string>>()

/** 助理敏感记忆的解锁许可（设备 id → 到期时刻）：只在内存里，重启即失效；Face ID 在手机上判（软闸，见 phone/asstMemory.ts） */
const asstUnlocks = new Map<string, number>()

/** 读一个文件给手机看。**两道校验，缺一不可**（技术设计文档「数据流」那节）：
 *  ① 渲染层的 resolveFile —— 这个 id 得是该项目 Frame 里真实存在的节点
 *  ② 这里的 fsGuard —— 解析出的路径得在项目根 / 知识库根内
 *  顺序不能反：先拿路径再判边界。反过来（手机直接给路径）的话，
 *  项目根里**任何**文件都能被读，包括没摆上画布的 .env。 */
/** 凭证拦截的上下文：三个主目录 + 应用数据目录（原样与 realpath），同 pluginHost 的 dropRefuseCtx / 对话附件 */
function refuseCtx(): { homes: string[]; platform: NodeJS.Platform; denyRoots: string[] } {
  const ud = app.getPath('userData')
  const roots = [ud]
  try { roots.push(fs.realpathSync.native(ud)) } catch { /* 还没建 */ }
  return { homes: [...new Set([os.homedir(), os.userInfo().homedir, applicationHome()])], platform: process.platform, denyRoots: [...new Set(roots)] }
}
/** 手机是不可信客户端：画板里摆了 .env / 私钥 / 凭证目录里的文件，也不给手机看。放在「节点真在 Frame 里」和 fsGuard 之后、任何读取之前 */
function refuseSensitive(file: string): Res | null {
  const why = phoneRefuse(file, refuseCtx())
  return why ? { code: 403, body: { error: 'sensitive-file', reason: why } } : null
}

/** 手机要读的那个文件：画布节点（projectId + nodeId），或对话资产的句柄（h，chatAssets.ts）。两样只能给一样 */
async function locateFile(args: Record<string, unknown>, deviceId: string): Promise<{ path: string; kind: 'doc' | 'image' | 'html'; video?: true } | Res> {
  const { projectId, nodeId, h } = args
  if (h !== undefined) {
    if (projectId !== undefined || nodeId !== undefined) return { code: 400, body: { error: 'bad-args' } }
    const r = await openHandle(h, deviceId, assetDeps(deviceId))
    if ('error' in r) return { code: r.code, body: { error: r.error, ...(r.error === 'sensitive-file' ? { reason: 'sensitive-name' } : {}) } }
    if (r.open === 'desk' || r.open === 'pdf') return { code: 415, body: { error: 'not-text' } } // PDF 走 /media
    return { path: r.path, kind: r.open === 'image' || r.open === 'html' ? r.open : 'doc', ...(r.open === 'video' || r.open === 'audio' ? { video: true as const } : {}) }
  }
  if (typeof projectId !== 'string' || typeof nodeId !== 'string') return { code: 400, body: { error: 'bad-args' } }
  const found = (await queryRenderer('resolve', { projectId, nodeId })) as { path: string; kind: 'doc' | 'image' | 'html'; video?: true } | null
  return found ?? { code: 404, body: { error: 'not-in-frame' } }
}

/** thumb（2026-10-26，对话里「放进画布的文件」的缩略图）：图片节点回电脑缩好的图（thumb.ts：不在主进程解码、一次一张、有缓存）；
 *  缩不了回 415 no-thumb（不退回原图）。只影响图片，校验一道不少；旧手机不带它，回包不变 */
async function readFile(args: Record<string, unknown>, deviceId: string): Promise<Res> {
  const thumb = !!args.thumb
  const found = await locateFile(args, deviceId)
  if ('code' in found) return found
  // 视频不走这条（整份 base64 塞 JSON，几十 MB 就把主进程内存和手机都压垮）：明说改走 GET /media。
  // 老 App 会把它当图片请求到这里 —— 以前拿到的是一张坏图，现在是一句明确的拒绝
  if (found.video) return { code: 415, body: { error: 'use-media' } }

  const g = guardPath(found.path)
  if (!g.ok) return { code: 403, body: { error: 'out-of-bounds' } }
  const refused = refuseSensitive(g.path)
  if (refused) return refused

  try {
    if (found.kind === 'image') {
      // 图片先原样回，压缩留到第 5 步（手机页面）时按实际观感调。
      // 大图先挡住：几十 MB 的原图在手机上没有意义，还占满带宽（上限见 phoneLimits）。
      const st = fs.statSync(g.path)
      if (st.size > MAX_IMAGE) return { code: 413, body: { error: 'image-too-large' } }
      if (thumb) {
        // 缩不了不退回原图（第二轮审查 M2：gif / svg / 超大像素原来会整份原图当缩略图发，手机还一直攥着）
        const small = await thumbOfFile(g.path)
        return small ? { code: 200, body: { kind: 'image', dataUrl: small } } : { code: 415, body: { error: 'no-thumb' } }
      }
      const b64 = fs.readFileSync(g.path).toString('base64')
      const ext = path.extname(g.path).slice(1).toLowerCase()
      const mime = ext === 'jpg' ? 'jpeg' : ext === 'svg' ? 'svg+xml' : ext
      return { code: 200, body: { kind: 'image', dataUrl: `data:image/${mime};base64,${b64}` } }
    }
    if (found.kind === 'html') {
      const st = fs.statSync(g.path)
      if (st.size > MAX_HTML) return { code: 413, body: { error: 'html-too-large' } }
      // 手机页把它放进 sandbox="allow-scripts"（不给 allow-same-origin）的 iframe 里：
      // 报告自己的脚本能跑，但它是不透明来源，读不到手机页 localStorage 里的配对 token、也碰不到父页面
      return { code: 200, body: { kind: 'html', text: fs.readFileSync(g.path, 'utf8') } }
    }
    // 只读前 MAX_TEXT 字节，不整份读进内存（原来 readFileSync 整份再截，1GB 的日志会先整份进主进程）。
    // 响应形状不变（老 App 照用）；多的 size / nextOffset 是给新 App 接着用 fileChunk 翻页的
    const c = readChunk(g.path, 0, MAX_TEXT, MAX_TEXT) // 第 4 个参数：单页上限放宽到文本上限（默认的 1MB 会把旧 file 动作压低）
    if (!c.ok) return c.reason === 'binary' ? { code: 415, body: { error: 'not-text' } } : { code: 404, body: { error: 'read-failed' } }
    return {
      code: 200,
      body: {
        kind: 'doc',
        text: c.text,
        // **明说截断了**。静默截会让人以为文件就这么长，然后按半截内容做判断
        truncated: !c.eof,
        size: c.size,
        nextOffset: c.nextOffset
      }
    }
  } catch {
    return { code: 404, body: { error: 'read-failed' } }
  }
}

/** 文本文件分页读。**边界和 readFile 同一套**：先靠渲染层认出「这是该项目 Frame 里真实存在的节点」，
 *  再过 fsGuard 判路径在项目根 / 知识库根内 —— 手机只给节点 id 和偏移，从不给路径。
 *  只有文本节点（doc）能分页；图片、HTML 整份给不分页（截一半的 HTML 是坏页面）。 */
async function readFileChunk(args: Record<string, unknown>, deviceId: string): Promise<Res> {
  const found = await locateFile(args, deviceId)
  if ('code' in found) return found
  if (found.kind !== 'doc') return { code: 415, body: { error: 'not-text' } }
  const g = guardPath(found.path)
  if (!g.ok) return { code: 403, body: { error: 'out-of-bounds' } }
  const refused = refuseSensitive(g.path)
  if (refused) return refused
  const r = readChunk(g.path, args.offset, args.limit)
  if (!r.ok) {
    if (r.reason === 'range') return { code: 416, body: { error: 'bad-range' } }
    if (r.reason === 'binary') return { code: 415, body: { error: 'not-text' } }
    return { code: 404, body: { error: 'read-failed' } }
  }
  return { code: 200, body: { kind: 'doc', text: r.text, offset: r.offset, nextOffset: r.nextOffset, size: r.size, eof: r.eof } }
}

/** 页面内容的短哈希。**判「新旧」要看内容，不能看版本号** ——
 *  开发中改了页面但版本号没变是常态，2026-08-30 实测就卡在这儿：
 *  用户手机上跑的是旧 JS，而版本号一模一样，自动重载不会触发。 */
function pageStamp(name = 'index.html'): string {
  try {
    // 和 readPage 里那次算的是**同一个输入**（替换 BUILD 之前的内容）
    const raw = pageSource(name)
    return createHash('sha1').update(raw).digest('hex').slice(0, 8)
  } catch {
    return 'unknown'
  }
}

/** 读页面并把版本占位替换掉。**每次现读** —— 省得「改了页面手机上不生效」多一个来源。
 *  下发时带 ETag（= 这个哈希），没变的话手机那次就是 304、零 body（2026-11-13，见 httpCache.ts）。 */
/** 手机处理中气泡那一行字：卡在审批上就明说「去电脑上允许」，否则是正在跑的那个工具。
 *  标签在主进程里都是中文原文（给 AI 那侧的），这里按电脑界面语言翻 */
function phoneActivity(sid: string): string {
  const wait = readAwaiting(sid)
  if (wait) return tm('errCore.phone.awaitingApproval', { what: localizeExecLabelWith(wait, tm) })
  return localizeExecLabelWith(readActivity(sid), tm)
}

/** 动态回包补字段要的四样（phone/status.ts 的 enrichStatus 是纯函数，取数从这里注入） */
const statusDeps: EnrichDeps = {
  activity: (sid) => localizeExecLabelWith(readActivity(sid), tm),
  pendingCard: (sid) => pendingCardOf(sid),
  owner: (sid) => sessionOwnerOf(sid),
  lastText: (sid) => {
    const last = readTranscript(sid, 6).filter((e) => e.role === 'assistant' && !e.card && e.text.trim()).pop()
    return last ? plainLine(last.text) : ''
  }
}
/** 手机自己拉 status 时多补一样：每行的最新对话摘要（2026-11-19）。推送那条路（currentNotices）只要 notices、用不着它，所以单独一份，不去读盘 */
const statusReplyDeps: EnrichDeps = { ...statusDeps, summaries: readSummariesForPhone }

/** 这一刻的提醒（推送用，phone/push.ts）：跟手机拉 status 拿到的 notices 是同一份算法、同一份数据 */
export async function currentNotices(): Promise<PhoneNotice[]> {
  const raw = (await queryRenderer('status', {})) as StatusView | null
  if (!raw || !Array.isArray(raw.waiting) || !Array.isArray(raw.running)) return []
  return enrichStatus(raw, statusDeps).notices
}

/** 对话同源（`chat` / `execDetail`，2026-10-22）：每个会话 / 历史键一份「手机看到哪一版」的记录 */
const chatSync = createChatSync()
function wakeBodyEnabled(): boolean {
  return process.env.EAS_PHONE_CHAT_POLL_ONLY !== '1' && process.env.EAS_PHONE_CHAT_WAKE_HINT_ONLY !== '1'
}

/** Bot 对话：手机手里的会话号可能没了（电脑重启过）或打开时还没起来，按编号换成此刻活着的那个；没有活的就只看历史 */
function chatTarget(args: Record<string, unknown>): ReturnType<typeof chatTargetOf> {
  const bot = args.kind === 'terminal' ? null : parseBotTaskId(args.historyKey)
  return chatTargetOf(bot ? { ...args, sessionId: botSessionOf(bot) ?? '' } : args)
}

/** 手机的 send / stop / answerCard 是不是冲着一段 Bot 对话来的：先认长期编号，再认会话号 */
function botOf(args: Record<string, unknown>): BotConversationKey | null {
  return parseBotTaskId(args.historyKey) ?? (typeof args.sessionId === 'string' ? botSessionConversation(args.sessionId) ?? null : null)
}
/** 这三个动作不进普通队列：转给工作台里挂着的 Bot 窗格去办（features/phone/botChat.ts），凭据在那边 */
async function askBotPane(action: 'botSay' | 'botStop' | 'botAnswer', bot: BotConversationKey, args: Record<string, unknown>) {
  const r = await queryRenderer(action, { ...args, historyKey: botTaskId(bot), projectId: bot.projectId }, 25_000).catch((e: unknown) => ({ ok: false, reason: 'renderer:' + (e instanceof Error ? e.message : '') }))
  const reply = botChatReplyOf(r, tm)
  const sid = botSessionOf(bot)
  if (reply.code === 200 && sid) mainWindow()?.webContents.send('phone:touched', sid)
  return reply
}

/** Ordinary read and changed wait share the same view, redaction and delta builder. Only ordinary chat touches draft ACK. */
function readChatReply(args: Record<string,unknown>, { sid, hk, key }: ChatTarget, inline: boolean) {
  // Capture in the same synchronous turn as the snapshot. Old clients don't pay for the extra field.
  const { live, m } = mergedFor(sid, hk)
  if (inline && !live) return null
  const wake = process.env.EAS_PHONE_CHAT_POLL_ONLY !== '1' && args.watch === 1 && !args.before && sid && live ? phoneChatWake.cursor(sid) : ''
  const deps: PhoneViewDeps = {
    t: tm as PhoneViewDeps['t'],
    lang: currentLangValue(),
    plugins: pluginsLite(),
    pendingCardId: sid ? pendingCardOf(sid)?.id : undefined,
    payGrantUntil: spendAuth().status().grantUntil,
    owner: sid ? sessionOwnerOf(sid) : undefined,
    cwd: sid ? planCardSessionForHost(sid)?.cwd : undefined,
    team: wantsTeam(args),
    cardStates: sid ? readCardStates(sid) : undefined
  }
  // streaming：此刻正在吐字（最近一个相关事件是 text.delta，session.ts 的 readStreaming，裁定 R30）。手机按它画光标，不再自己猜（R28）。
  // 不用「半句非空」：omp 同一条 message 中途开工具不发 text.done，半句会挂过整个工具运行期
  // 共用队列（P1b）：队列 / 只读从 session.ts 读（只读看，不建队列）；交回的那几句按 id 确认（T1：请求带 ackReturned 的一直给到它确认，没带的旧 App 取一次就没），
  // 交给 chatReply 只在同步回包里读 / 确认（翻页 / stale 不碰）；
  // notice = 没有失败卡的致命错误（P1a 遗留 E1）
  const pq = sid ? readPhoneQueue(sid) : null
  const reply = chatReply(args, {
    key, m, live, deps, sync: chatSync, busy: sid ? isSessionBusy(sid) : false, activity: sid ? phoneActivity(sid) : '', streaming: sid ? readStreaming(sid) : false,
    ...(pq ? { queue: pq.view, readOnly: pq.readOnly } : {}),
    returned: inline ? undefined : returnedFor(sid, READ_ONLY, syncReturnedForPhone), // 只读档不碰交回的那几句（复审 M2）
    cfg: sid ? readPhoneCfg(sid) ?? undefined : undefined,
    approval: sid ? scrubApprovalDetail(phoneApprovalOf(sid), planCardSessionForHost(sid)?.cwd, refuseCtx()) : undefined,
    notice: sid ? readChatNotice(sid) : undefined
  })
  return wake ? { ...reply, body: { ...(reply.body as object), wake, ...(wakeBodyEnabled() ? { wakeBody: 1 } : {}) } } : reply
}
/** 插件清单（插件执行卡识别用）：缓存 + 装卸启停 / 语言变了作废 + 出错退回上一份（规则与出处见 chatAction.ts 的 createPluginsLite） */
const pluginsLite = createPluginsLite({
  list: listPlugins,
  localize: localizePlugin,
  lang: currentLangValue,
  onChanged: (cb) => { onPluginChanged(() => cb()) },
  warn: (e) => console.error(`[phone] 插件清单读取失败，沿用上一份：${e instanceof Error ? e.message : String(e)}`) // i18n-allow: 日志
})

/** 手机页源码：版本号 + **按电脑当前界面语言注入的文案**（2026-10-02 手机页接入中英文）。
 *  页面是不经打包的静态文件，用不了渲染层的 t()，所以由这里把 phone 区域词典塞进 `/*__EAS_I18N__*\/null` 占位。
 *  **pageStamp 与 readPage 都走它** —— 语言一换，指纹跟着变，手机页的 watchVersion 会自己重载成新语言。
 *  JSON 进 <script> 前转义 `<` 与 U+2028/2029：文案里出现 `</script>` 也截不断脚本。 */
function pageSource(name = 'index.html'): string {
  const lang = currentLangValue()
  const payload = JSON.stringify({ lang, dict: lang === 'en' ? phoneEn : phoneZh })
    .replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
  return fs
    .readFileSync(pageFile(name), 'utf8')
    .replace(/__EAS_VER__/g, app.getVersion())
    .replace('/*__EAS_I18N__*/null', () => payload)
}

function readPage(name = 'index.html'): string {
  const raw = pageSource(name)
  // **哈希算的是「替换 BUILD 之前」的内容** —— 否则每次替换都会改变内容、
  // 再算又得到新哈希，自己追自己的尾巴
  const stamp = createHash('sha1').update(raw).digest('hex').slice(0, 8)
  return raw.replace(/__EAS_BUILD__/g, stamp)
}

/** 配对相关的事写进留痕（2026-10-03 补：原来只记已配对设备的接口调用，谁来配过对查不到） */
export function auditPair(action: string, name: string, detail: string, outcome?: 'allowed' | 'denied' | 'expired'): void {
  audit.record({ at: Date.now(), deviceId: '-', deviceName: name.slice(0, 24) || '-', action, detail, ...(outcome ? { outcome } : {}) })
}

/** 发一份正文：够大的文本按 `Accept-Encoding` 压一下（2026-11-13）。
 *  **压缩走异步**（zlib 的线程池）—— 这是主进程，同步压一份 500KB 的长文档会卡住整个界面。
 *  压不动 / 太小 / 客户端不收，就原样发，和以前一模一样。
 *  `Vary: Accept-Encoding` 一定要给：手机那头缓存的键里得带上它，否则换个客户端可能拿到压过的那份。 */
function sendBody(res: http.ServerResponse, code: number, buf: Buffer, contentType: string, extra: Record<string, string>, req: http.IncomingMessage): void {
  const head = (body: Buffer, enc?: string): void => {
    if (res.writableEnded || res.socket?.destroyed) return
    res.writeHead(code, {
      'Content-Type': contentType,
      'Content-Length': String(body.length),
      // 同 `/media`：别让浏览器按内容猜类型。面板那条风险低一档（沙箱 iframe、origin 是 null），但同一处修更省事
      'X-Content-Type-Options': 'nosniff',
      Vary: 'Accept-Encoding',
      ...(enc ? { 'Content-Encoding': enc } : {}),
      ...extra
    })
    res.end(body)
  }
  if (!shouldGzip({ accept: req.headers['accept-encoding'], contentType, bytes: buf.length })) { head(buf); return }
  zlib.gzip(buf, (err, out) => { if (err || !out || out.length >= buf.length) head(buf); else head(out, 'gzip') })
}

/** 一个请求的完整处理。鉴权和白名单各只有一处，都在这里。
 *  via：请求从哪个口进来 —— 'tunnel' 只可能来自隧道（见 tunnelTls） */
async function handle(req: http.IncomingMessage, body: string, via: 'lan' | 'tunnel' = 'lan', signal?: AbortSignal): Promise<Res> {
  const url = (req.url ?? '/').split('?')[0]
  // ── 团队房间 /room/*：有自己的鉴权（房间 token，与手机 token 互不相通），只依赖 hooks.room、不依赖手机状态，
  //    所以放在 not-ready 判断之前。handleRoom 自己兜住异常；这里再兜一层，因为 answer() 没有 catch，reject 会让连接干挂着 ──
  if (url.startsWith('/room/')) {
    if (!hooks?.room) return { code: 404, body: { error: 'no-room' } }
    const a = req.headers['authorization']
    try {
      return await hooks.room.handle({ method: req.method ?? 'GET', url: req.url ?? url, authorization: typeof a === 'string' ? a : undefined, body, via })
    } catch {
      return { code: 500, body: { error: 'room-error' } }
    }
  }

  const st = hooks?.getState()
  if (!st) return { code: 503, body: { error: 'not-ready' } }

  // ── 不需要 token 的三个 ──────────────────────────────────
  // **带上版本号**：手机页拿它跟自己那份比，不一样就自己重载 ——
  // 不然电脑升级之后手机上会一直跑旧 JS（见 resources/phone 的 watchVersion）。
  // 这条不要 token：它只回一个版本号，而「页面是不是过期了」得在配对之前就能问
  if (req.method === 'GET' && url === '/health')
    return { code: 200, body: { ok: true, version: app.getVersion(), build: pageStamp() } }

  if (req.method === 'GET' && (url === '/' || url === '/index.html')) {
    // 扫码打开页面：地址里带着配对码（?c=），这是这张码第一次出现在网络上，比用户按「连接」早。当场把它记到这个来源名下
    if (via === 'lan') ownCodeIfShown(req, st)
    try {
      // **把版本号打进页面**：手机浏览器缓存这个页面时，用户看到的可能是旧版 JS，
      // 而页面本身看起来一切正常。有了这个标记，「你手机上显示的是哪个版本」
      // 一问就知道，不用来回猜（2026-08-30 为此来回了好几轮）。
      //
      // 条件请求（2026-11-13）：**先比 ETag 再决定读不读文件**。页面今天 263KB，
      // 没变的话这一下就是 304 零 body（旧的 no-store 让它每次全传，见 answer()）。
      const tag = etagOf(pageStamp())
      if (notModified(req.headers['if-none-match'], tag)) return { code: 304, body: {}, noBody: true, headers: { ETag: tag } }
      return { code: 200, body: { __html: readPage() }, headers: { ETag: tag } }
    } catch {
      return { code: 500, body: { error: 'page-missing' } }
    }
  }

  // ── 手机上的插件面板：壳页（2026-11-11，P1）────────────────────────────────
  // **和 `/` 一样不要 token**：它是一份静态页，里面没有任何数据 —— 面板内容要票（见下），
  // 对电脑说话要 Bearer（壳页从同源的 localStorage 里取，和 index.html 同一把）。
  // 这么分的好处是壳页随便刷新都不会「票已用过」，而真正要守的那道（面板文档）一张票只用一次。
  if (req.method === 'GET' && url === '/panel') {
    try {
      // 同 `/`：壳页也是静态的，带 ETag 让它没变时走 304
      const tag = etagOf(pageStamp('panel.html'))
      if (notModified(req.headers['if-none-match'], tag)) return { code: 304, body: {}, noBody: true, headers: { ETag: tag } }
      return { code: 200, body: { __html: readPage('panel.html') }, headers: { ETag: tag } }
    } catch {
      return { code: 500, body: { error: 'page-missing' } }
    }
  }

  // ── 手机上的插件面板：面板文档 ─────────────────────────────────────────────
  // 插件给的那份 HTML，**CSP 走响应头**（srcdoc / blob 会继承壳页 CSP，插件的内联脚本必死 —— panelHtml.ts 开头那段）。
  // 凭证只有一次性票：`iframe.src` 带不了 Authorization 头（`/media` 那条 Bearer 的路子在这儿不适用）。
  // 票是 panelOpen 发的，那一步已经过了 Bearer + 白名单 + 只读档；这里再核一次只读档（档位可能在发票之后才改）。
  if (req.method === 'GET' && url === '/panel/doc') {
    const q = new URL(req.url ?? '/', 'http://x').searchParams
    const claimed = panelTickets.consume(q.get('t'))
    if (!claimed || claimed.session !== (q.get('s') ?? '')) return { code: 403, body: { error: 'bad-ticket' } }
    if (!isAllowed('panelOpen', READ_ONLY)) return { code: 403, body: { error: 'not-allowed' } }
    const doc = phonePanelDoc({ deviceId: claimed.deviceId, session: claimed.session })
    if (!doc) return { code: 410, body: { error: 'gone' } }
    // CSP 里把**这份文档自己的来源**写明白（`https://<这台电脑的 host:port>`）：
    // 沙箱 iframe 的 origin 是不透明的，WebKit 下 `'self'` 匹配不上 —— 只靠 `'self'` 的话手机 Safari 里
    // 面板的图一张都加载不了（2026-11-13 iOS 真机实测，电脑侧一个请求都没收到）。见 panelHtml.panelCspWithOrigin
    const host = typeof req.headers.host === 'string' ? req.headers.host : ''
    const origin = host ? ((req.socket as { encrypted?: boolean }).encrypted ? 'https://' : 'http://') + host : ''
    const csp = origin ? panelCspWithOrigin(doc.headers['Content-Security-Policy'], origin) : doc.headers['Content-Security-Policy']
    return { code: 200, body: { __html: doc.html }, headers: { ...doc.headers, 'Content-Security-Policy': csp } }
  }

  if (req.method === 'POST' && url === '/pair') {
    // **隧道上不许输配对码**（A3 定稿 D3）：在外面绑定只走同账号凭票。知道门牌号的人不该能对着你的电脑试码
    if (via === 'tunnel') return { code: 403, body: { error: 'lan-only' } }
    let code = ''
    let name: string | undefined
    try {
      const j = JSON.parse(body || '{}') as { code?: unknown; name?: unknown }
      code = typeof j.code === 'string' ? j.code : ''
      name = typeof j.name === 'string' ? j.name : undefined
    } catch {
      return { code: 400, body: { error: 'bad-json' } }
    }
    const { claim } = await import('./pairing')
    // **这张码已经归了别的来源**（它先扫码打开了页面，或先提交了配对）**：不收**（2026-11-27，理由在 pairClaim.ts 文件头）。
    // 放在 claim() 之前：别的来源此刻连「码对不对」都不该问得到，也不能拿错码把这张码打作废。
    // 留痕每张码只记第一次——不然反复提交就能把「手机做过什么」冲掉（那里一共只留 200 条）
    const from = req.socket.remoteAddress ?? ''
    // 说不出来源的不收：连接在处理到这里之前已经断了，它也收不到回包；收了的话这一单没有主人，之后谁都能再来顶掉它
    if (!from) return { code: 400, body: { error: 'no-source' } }
    const cur = st.pending
    if (cur && !cur.remote && cur.code && claims.heldByOther(cur.code, from)) {
      if (claims.noteDenied(cur.code)) auditPair('pair', name ?? '', 'claimed', 'denied')
      return { code: 409, body: { error: 'claimed' } }
    }
    const r = claim(st, code, name, Date.now(), crypto.randomUUID())
    if (!r.ok) {
      if (r.state) hooks?.setState(r.state)   // 输错计数 / 输错到上限作废
      if (r.reason === 'bad-code' || r.reason === 'locked') auditPair('pair', name ?? '', r.reason, 'denied')
      return { code: 400, body: { error: r.reason } }
    }
    // 码对了：这张码还没有主人的话（手输的码，没有经过「扫码打开页面」那一步），提交的这一方就是主人
    claims.present(code, from)
    hooks?.setState(r.state)
    hooks?.onClaim()
    auditPair('pair', name ?? '', 'claim', 'allowed')
    // 领取凭据：只给提交配对码的这一方，/pair/wait 凭它取 token（见 claimMatches）
    return { code: 200, body: { ok: true, claim: claims.issue() } }
  }

  // ── 在外面绑定（A3）：只在隧道口上有 ──────────────────────────
  // 凭票（同账号）→ 安全码（防冒充）→ 等电脑前的人点允许（和局域网同一道 approve）
  // ── 手机连接码配对（SPAKE2+，只走隧道）：同账号凭票 + 手机证明知道六位码 = 免在电脑上点允许 ──
  // 逻辑与顺序保证在 pakeRoutes.ts（可单测）；设计见 docs/reports/2026-10-17-phone-pin-pairing-design.html
  if (req.method === 'POST' && (url === '/pair/pake/params' || url === '/pair/pake/start' || url === '/pair/pake/finish')) {
    if (!hooks) return { code: 503, body: { error: 'not-ready' } }
    const h = hooks
    const { handlePake } = await import('./pakeRoutes')
    return handlePake(url, body, {
      via,
      now: Date.now(),
      remotePairAllowed: () => h.remotePairAllowed(),
      verifyTicket: (t) => h.verifyTicket(t),
      certPin: () => h.getIdentity().identity.pin,
      pin: h.pin,
      audit: auditPair,
      hits: { start: remoteHits, light: pakeLightHits },
      saveHits: (x) => { remoteHits = x.start; pakeLightHits = x.light }
    })
  }

  if (req.method === 'POST' && url === '/pair/remote') {
    if (via !== 'tunnel') return { code: 404, body: { error: 'no-route' } }
    let ticket: unknown, nonce: unknown, name = ''
    try {
      const j = JSON.parse(body || '{}') as { ticket?: unknown; nonce?: unknown; name?: unknown }
      ticket = j.ticket; nonce = j.nonce; name = typeof j.name === 'string' ? j.name : ''
    } catch {
      return { code: 400, body: { error: 'bad-json' } }
    }
    const rp = await import('./remotePair')
    // 顺序有讲究：格式 → 开关 → 限流 → 占线 → 才去账号服务（那一步会用到这台电脑的登录、可能碰钥匙串）
    if (!rp.validTicket(ticket) || !rp.validNonce(nonce)) return { code: 400, body: { error: 'bad-request' } }
    if (!hooks?.remotePairAllowed()) { auditPair('pair-remote', name, 'disabled', 'denied'); return { code: 403, body: { error: 'remote-disabled' } } }
    const rl = rp.rateLimit(remoteHits, Date.now())
    remoteHits = rl.hits
    if (!rl.ok) { auditPair('pair-remote', name, 'rate-limited', 'denied'); return { code: 429, body: { error: 'rate-limited' } } }
    const { claimLive, claimRemote } = await import('./pairing')
    // 先看一眼占线，省得占线时还去打扰账号服务；但这只是早退 ——
    // 校验是异步的，两张票同时进来都能通过这一眼，所以**写状态前还要在 claimRemote 里按最新状态再判一次**
    if (claimLive(hooks.getState().pending, Date.now())) return { code: 409, body: { error: 'busy' } }
    const v = await hooks.verifyTicket(rp.ticketHash(ticket))
    if (!v.ok) { auditPair('pair-remote', name, 'ticket-' + v.reason, 'denied'); return { code: 403, body: { error: 'bad-ticket' } } }
    const desktopNonce = rp.newNonce()
    const sas = rp.sasOf(hooks.getIdentity().identity.pin, nonce, desktopNonce)
    // 名字以账号服务上那张票里的为准（手机存票时写的），请求里自报的只作兜底
    const shown = v.phoneName || name
    const reg = claimRemote(hooks.getState(), { reqId: crypto.randomUUID(), deviceName: shown, sas, ttlMs: rp.REMOTE_PAIR_TTL_MS }, Date.now())
    if (!reg.ok) { auditPair('pair-remote', shown, 'busy', 'denied'); return { code: 409, body: { error: 'busy' } } }
    hooks.setState(reg.state)
    hooks.onClaim()
    auditPair('pair-remote', shown, 'ticket-ok', 'allowed')
    return { code: 200, body: { ok: true, claim: claims.issue(), nonce: desktopNonce, ttlMs: rp.REMOTE_PAIR_TTL_MS } }
  }

  if (req.method === 'GET' && url === '/pair/wait') {
    // 电脑上点了「允许」之后，index.ts 会把明文 token 暂存到 issuedToken；
    // 手机轮到它就取走，**取走即清**——明文在系统里只存在这一瞬。
    // **必须带领取凭据**（2026-10-02 补）：原来这里不认人，电脑上点了允许之后谁先来拉谁拿走 token ——
    // 同一局域网里另一台在轮询的设备就能抢到。凭据只在 POST /pair 成功时回给提交方，以最后一次提交为准
    //（同一张码被重复提交时电脑上显示的也是后来者的名字，你点允许认的就是它）
    const claimArg = new URL(req.url ?? '/', 'http://x').searchParams.get('claim') ?? ''
    if (!claims.matches(claimArg)) return { code: 403, body: { error: 'bad-claim' } }
    const t = takeIssuedToken()
    if (t) { claims.clear(); return { code: 200, body: { token: t } } }
    // 电脑上点了拒绝 / 这一单过期了：明说，别让手机干等到超时（原来会一直回 pending，等满 2 分钟）
    const { pairExpired } = await import('./pairing')
    const cur = st.pending
    if (!cur || !cur.claimed || pairExpired(cur, Date.now())) { claims.clear(); return { code: 410, body: { error: 'gone' } } }
    // 还没点 → 200 + 空，让手机继续等。用 204/404 会让 fetch 那边多分一层情况
    return { code: 200, body: { pending: true } }
  }

  // ── 以下都要 token ───────────────────────────────────────
  const auth = req.headers['authorization']
  const token = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : ''
  const dev = token ? findDevice(st, sha256(token)) : null
  // **401 故意不区分原因**：区分了等于告诉探测方「这个 token 曾经有效」。
  // 手机端把 401 一律当「要重新配对」，反正用户的动作是同一个。
  if (!dev) return { code: 401, body: { error: 'unauthorized' } }
  // 已配对的手机经隧道来了：告诉 index.ts「有人要用」，局域网口关着的话它会在当前网络上打开（lanFollow.ts）。
  // **必须在验过令牌之后**——没配对的人不能靠敲隧道让这台电脑在某个网络上开口。
  // 手机报的「我现在连着哪些私有网络」也只在这里读（netHint.ts）：同一个请求、同一枚令牌，别人替它报不了
  if (via === 'tunnel') hooks?.onTunnelDevice?.(dev.id, parseNetHint(req.headers[NET_HINT_HEADER]))

  if (req.method !== 'POST' || url !== '/api') return { code: 404, body: { error: 'no-route' } }

  let action = ''
  let args: Record<string, unknown> = {}
  try {
    const j = JSON.parse(body || '{}') as { action?: unknown; args?: unknown }
    action = typeof j.action === 'string' ? j.action : ''
    args = j.args && typeof j.args === 'object' ? (j.args as Record<string, unknown>) : {}
  } catch {
    return { code: 400, body: { error: 'bad-json' } }
  }

  // 电脑上中途换了 agent：手机手里还是旧会话 id，在这一处换成现在这家的
  if (typeof args.sessionId === 'string') args.sessionId = currentSessionId(args.sessionId)

  // **白名单闸。在进任何业务分支之前。**
  // 不在表上的一律 403 —— 藏起手机上的按钮不算白名单。
  if (!isAllowed(action, READ_ONLY)) return { code: 403, body: { error: 'not-allowed' } }

  // A stream can wake several times per second. Don't synchronously persist/broadcast lastSeen on every read.
  if (action === 'chatWait' || action === 'chat') touchStatic(st, dev)
  else hooks?.setState(touch(st, dev.id, Date.now()))

  // `/asset` 的 cookie 票（2026-11-13）：**这一刻已经过完鉴权了**，顺手把票种给这台设备的浏览器，
  // 之后页面里的 `<img src="/asset?…">` 就能自动带上（`<img>` 带不了 Authorization 头）。
  // 每次 /api 都续一张：票是随机的、只认 /asset、HttpOnly，页面自己读不到，也就无从泄漏给插件面板。
  if (action !== 'chatWait') {
    const assetTicket = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '').slice(0, 8)
    issueTicket(assetTickets, dev.id, assetTicket, Date.now())
    extraResHeaders.set(req, { 'Set-Cookie': setCookieLine(assetTicket, via === 'tunnel' || !plain) })
  }

  // **留痕：放在业务分支之前，成不成都记。**
  // 记在这里而不是各分支里，是因为「记录一次请求」这件事不该依赖某个分支记得去调它 ——
  // 漏一个分支就是一个看不见的盲区，而盲区正是留痕最不能有的东西。
  const line = audit.describe(action, args)
  if (line) {
    audit.record({ at: Date.now(), deviceId: dev.id, deviceName: dev.name, action, detail: line })
    hooks?.onClaim() // 复用「推一次状态」——界面上的留痕列表要跟着更新
  }

  // ── 新建对话：**立即执行，不等电脑上确认** ────────────────────
  //
  // 原来这里挂了一道「等人在电脑上点允许」的闸，2026-08-29 拆掉了。
  // 用户一句话点破：**要求电脑确认，恰恰假设了你能碰到电脑** ——
  // 而这个功能存在的理由就是人不在电脑前。那道闸让功能在它唯一的使用场景下失效。
  //
  // 拆掉之后风险并没有变高，因为这个动作本身是**惰性的**：
  // 它只是往画布上加一个空的对话节点（addFileNode），**不启动任何进程**——
  // CLI 要等有人真的发消息才起。我早先把它说成「能在你电脑上拉起进程」，那是错的。
  //
  // 兜底的三样仍在：① 设备得先配过对（那一步有人工确认）；
  // ② 每一次都留痕；③ 只能建在已有的顶层 Frame 里，cwd 取项目自己的路径
  //（边界写在 renderer/features/phone/provider.ts 的 createSession）。
  if (action === 'newSession') {
    const make = async (): Promise<{ code: number; body: unknown }> => {
      try {
        const d = (await queryRenderer('createSession', args)) as
          | { ok: boolean; nodeId?: string; error?: string }
          | null
        const pid = String(args.projectId ?? '').slice(0, 8)
        // **成和不成都记。** 失败也是「手机试过这件事」，回到电脑前该看得见
        audit.record({
          at: Date.now(),
          deviceId: dev.id,
          deviceName: dev.name,
          action,
          detail: d?.ok ? tm('errCore.phone.auditNewChat', { pid }) : tm('errCore.phone.auditNewChatFail', { pid, error: d?.error ?? tm('errCore.phone.cantCreate') }),
          outcome: d?.ok ? 'allowed' : undefined
        })
        hooks?.onClaim()
        if (!d?.ok) return { code: 400, body: { error: d?.error ?? tm('errCore.phone.cantCreate') } }
        return { code: 200, body: { nodeId: d.nodeId } }
      } catch (e) {
        return { code: 503, body: { error: e instanceof Error ? e.message : String(e) } }
      }
    }
    // 手机带了请求号（2026-12-23 起）：回包丢了重试的是同一件事，不许再多建一个空对话
    const id = typeof args.requestId === 'string' ? args.requestId.slice(0, 64) : ''
    return id ? (await chatJobs.ask(dev.id + '|' + id, make)) ?? { code: 503, body: { error: tm('errCore.phone.cantCreate') } } : make()
  }

  // 新建 Bot（2026-12-23）：和上面不同，它会起进程（第一句当场发出去），所以话的长短与宿主命令按 send 那套先拒。
  // 建不建、用哪个 Bot、挂载与发送在渲染层（features/phone/newBot.ts）；等窗格挂上要几秒，时限放宽
  if (action === 'newBot') {
    const text = typeof args.message === 'string' ? args.message.trim() : ''
    if (!text) return { code: 400, body: { error: tm('errCore.phone.emptyMessage') } }
    if (text.length > 4000) return { code: 413, body: { error: tm('errCore.phone.messageTooLong') } }
    const pid = String(args.projectId ?? '').slice(0, 8)
    const note = (detail: string, ok: boolean): void => {
      audit.record({ at: Date.now(), deviceId: dev.id, deviceName: dev.name, action, detail, outcome: ok ? 'allowed' : undefined })
      hooks?.onClaim()
    }
    const refused = firstMessageRefusal(text, tm)
    if (refused) { note(tm('errCore.phone.auditNewBotFail', { pid, error: refused.body.error }), false); return refused }
    const id = typeof args.requestId === 'string' ? args.requestId.slice(0, 64) : ''
    const r = await botJobs.ask(dev.id + '|' + id, async () => {
      const x = botReplyOf(await queryRenderer('newBot', { projectId: args.projectId, requestId: id, message: text }, 25_000).catch((e: unknown) => ({ ok: false, reason: 'renderer:' + (e instanceof Error ? e.message : '') })), tm)
      note(x.code === 200 ? tm(x.existed ? 'errCore.phone.auditOldBot' : 'errCore.phone.auditNewBot', { pid }) : tm('errCore.phone.auditNewBotFail', { pid, error: String(x.body.error) }), x.code === 200)
      return x
    })
    return r ? { code: r.code, body: r.body } : { code: 200, body: { pending: true } }
  }

  // ── 给一个正在跑的会话发消息（第二步）────────────────────────────
  //
  // **不走 queryRenderer。** 那条路要渲染层应答，而渲染层里知道这个会话的
  // 只有那个 AgentChatView 组件 —— 当时画布会把视口外的面板整个卸掉，走它的话，
  // 「手机能不能发消息」就取决于「你电脑上的画布此刻滚到哪儿」—— 而这功能正是为够不着电脑时用的。
  // （现在面板一直挂着：视口外 / 折叠 / 后台空间只 hidden 不卸载，见 03b「多画布空间」；
  // 但会话本来就在主进程，发消息照样不绕渲染层。）
  //
  // 直接进主进程：会话在 sessions 表里，跟界面开没开无关。
  // **进的是电脑和手机共用的那条队列**（P1b，enqueueExternal）：AI 空闲时当场发出（体验同以前），忙时排着、这一轮真结束再放，
  // 回 200 { queued, position }——忙时不再 400（旧 App 眼里就是「发出去了」，只加不改）。
  // 桌面那侧的显示由放行那一刻推的 user.message 事件负责（session.ts deliverQueued；被拒的那句不再留在电脑对话里），
  // 面板没开时被 preload 缓冲接住，开的时候补上。团队成员 / 定时任务的会话手机只读（D5）、宿主命令只在电脑上（D3），都在 session.ts 判
  if (action === 'send') {
    let sid = typeof args.sessionId === 'string' ? args.sessionId : ''
    const text = typeof args.text === 'string' ? args.text.trim() : ''
    // 附件（2026-10-27 手机上传）：只给 id，路径在电脑上按这段对话的暂存 key 查（attachments service.lookup）
    const attIds = Array.isArray(args.attachments) ? args.attachments : []
    if (!text && !attIds.length) return { code: 400, body: { error: tm('errCore.phone.emptyMessage') } }
    // Bot 对话（2026-12-24）：不进普通队列，交给挂着的 Bot 窗格发。没在运行的也能接着说（会话由那边起）；一句要等几秒，没办完先回 pending，手机拿同一个号再问
    const bot = botOf(args)
    if (bot) {
      if (attIds.length || !text) return { code: 400, body: { error: 'attach-bot' } }
      if (text.length > 4000) return { code: 413, body: { error: tm('errCore.phone.messageTooLong') } }
      const cid = bot.conversationId.slice(0, 8)
      const note = (error?: unknown): void => {
        audit.record({ at: Date.now(), deviceId: dev.id, deviceName: dev.name, action, detail: error === undefined ? tm('errCore.phone.auditSend', { sid: cid, n: text.length }) : tm('errCore.phone.auditSendFail', { sid: cid, error: String(error) }), outcome: error === undefined ? 'allowed' : undefined })
        hooks?.onClaim()
      }
      const refused = firstMessageRefusal(text, tm)
      if (refused) { note(refused.body.error); return refused }
      const requestId = typeof args.requestId === 'string' && args.requestId ? args.requestId.slice(0, 64) : crypto.randomUUID()
      const r = await botSays.ask(dev.id + '|' + requestId, async () => {
        const x = await askBotPane('botSay', bot, { text, requestId })
        note(x.code === 200 ? undefined : x.body.error)
        return x
      })
      return r ?? { code: 200, body: { ok: true, pending: true } }
    }
    if (!sid) {
      const nodeId = typeof args.nodeId === 'string' ? args.nodeId : ''
      if (!nodeId) return { code: 400, body: { error: tm('errCore.phone.missingTarget') } }
      // 还没启动的对话没有暂存 key 可挂附件：手机上要先发一句字把它拉起来（两端在没启动时都不给加附件，这里兜底）
      if (attIds.length || !text) return { code: 400, body: { error: 'attach-needs-session' } }
      if (text.length > 4000) return { code: 413, body: { error: tm('errCore.phone.messageTooLong') } }
      const pid = String(args.projectId ?? '').slice(0, 8)
      // 宿主命令（/model /compact /协作 …）只在电脑上用（D3）：已有会话那支在 session.ts 的 enqueueExternal 里拒，这一支走渲染层起会话、不经它，所以在这里先拒。
      // 拒了也留痕（同下面启动失败那条），不走渲染层、不起进程
      const refused = firstMessageRefusal(text, tm)
      if (refused) {
        audit.record({ at: Date.now(), deviceId: dev.id, deviceName: dev.name, action, detail: tm('errCore.phone.auditStartChatFail', { pid, error: refused.body.error }) })
        hooks?.onClaim()
        return refused
      }
      // 模型键：没启动的对话手机先选好的模型 / 强度随第一条消息来。这里只检查形状；清单成员资格由渲染层按「起会话的那个 CLI」的清单判（边界在渲染层）
      const sp = parseSendParams(args.params)
      if (!sp.ok) {
        const bad = paramsErrorReply(sp.error, tm)
        audit.record({ at: Date.now(), deviceId: dev.id, deviceName: dev.name, action, detail: tm('errCore.phone.auditStartChatFail', { pid, error: bad.body.error }) })
        hooks?.onClaim()
        return bad
      }
      try {
        const d = (await queryRenderer('startSession', { ...args, message: text, params: sp.params })) as
          | { ok: boolean; sessionId?: string; error?: string; reason?: string }
          | null
        audit.record({
          at: Date.now(),
          deviceId: dev.id,
          deviceName: dev.name,
          action,
          // **只记长度不记正文**（同下面那条）
          detail: d?.ok
            ? tm('errCore.phone.auditStartChat', { pid, n: text.length })
            : tm('errCore.phone.auditStartChatFail', { pid, error: d?.error ?? tm('errCore.phone.cantStart') }),
          outcome: d?.ok ? 'allowed' : undefined
        })
        hooks?.onClaim()
        // 渲染层按起会话的 CLI 的清单校验没过：回成手机认得的机读码（bad-model / bad-effort），不起会话
        if (!d?.ok && (d?.reason === 'bad-model' || d?.reason === 'bad-effort')) return paramsErrorReply(d.reason, tm)
        if (!d?.ok || !d.sessionId) return { code: 400, body: { error: d?.error ?? tm('errCore.phone.cantStart') } }
        // 启动时第一条消息已经**送给 CLI 了**，不用再发一次；
        // 但 start 那条路不推 user.message，所以这里补记一笔 ——
        // 不补的话手机上「启动之后没有对话」（用户实测的原话）：
        // 他打的那句不见了，AI 的回复十几秒后才来，中间界面是空的
        noteExternalFirstMessage(d.sessionId, text)
        return { code: 200, body: { ok: true, sessionId: d.sessionId } }
      } catch (e) {
        return { code: 503, body: { error: e instanceof Error ? e.message : String(e) } }
      }
    }
    // **长度上限。** 手机端输入框限不住协议 —— 不设的话一次请求能把
    // 几 MB 文本灌进 CLI 的 stdin
    if (text.length > 4000) return { code: 413, body: { error: tm('errCore.phone.messageTooLong') } }
    // 带附件：一个都不能少——查不到（过期被清 / 不是这段对话的 / 乱填的）整条拒，手机把那几个附件标成要重传，不悄悄少发
    let atts: Awaited<ReturnType<ReturnType<typeof getAttachmentService>['lookup']>> = null
    let attKey = ''
    if (attIds.length) {
      if (attIds.length > PHONE_UPLOAD.maxFiles) return { code: 400, body: { error: 'too-many' } }
      const can = phoneCanAttach(sid)
      if (!can.ok) return { code: can.error === 'gone' ? 404 : 403, body: { error: can.error } }
      attKey = can.key
      atts = await getAttachmentService().lookup(attKey, attIds)
      if (!atts) return { code: 410, body: { error: 'attachment-gone' } }
    }
    // @ 点名（2026-11-03，手机助理）：只有助理会话认 mentions；手机只报节点 id，名字 / 状态用电脑画布目录重算，目录里没有的 id 整条拒（不悄悄少点名）。授权由 composeAssistantMessage 在主进程登记
    let mentionRefs: ReturnType<typeof vetMentions> | null = null
    if (args.mentions !== undefined) {
      if (sessionOwnerOf(sid) !== 'assistant') return { code: 400, body: { error: 'mentions-assistant-only' } }
      mentionRefs = vetMentions(args.mentions, ((await queryRenderer('assistantMentionables', {}).catch(() => [])) ?? []) as MentionChat[])
      if (!mentionRefs.ok) return mentionRefs.error === 'mention-gone' ? { code: 409, body: { error: 'mention-gone' } } : { code: 400, body: { error: 'bad-mentions' } }
    }
    const refs = mentionRefs && mentionRefs.ok ? mentionRefs.refs : undefined
    const r = atts ? enqueueExternal(sid, text, phoneSendParts(text, atts, readChatView(sid)?.capabilities?.nativeSlash?.map((c) => c.name)), refs) : enqueueExternal(sid, text, undefined, refs)
    if (r.ok && atts) void getAttachmentService().touch(attKey, atts.map((a) => a.id)) // 用过了，保留期重新算
    // 码映射（含失败时那句电脑语言的人话）在 queueAction.ts；deliverMessage 写死的中文拒收原句不转给手机
    const fail = r.ok ? null : queueErrorReply(r.error, tm)
    // **成和不成都记。** 失败也是「手机试过这件事」，回到电脑前该看得见。
    // **只记长度不记正文** —— 留痕的用途是「回来之后知道发生过什么」，
    // 不是把对话再存一份（audit.ts 顶部那条）
    audit.record({
      at: Date.now(),
      deviceId: dev.id,
      deviceName: dev.name,
      action,
      detail: fail
        ? tm('errCore.phone.auditSendFail', { sid: sid.slice(0, 8), error: fail.body.error })
        : atts
          ? tm('errCore.phone.auditSendFiles', { sid: sid.slice(0, 8), n: text.length, files: atts.length })
          : tm('errCore.phone.auditSend', { sid: sid.slice(0, 8), n: text.length }),
      outcome: fail ? undefined : 'allowed'
    })
    hooks?.onClaim()
    if (fail) return fail
    // **告诉渲染层「手机碰了这段会话」**，让它在画布上留个痕。
    // 发消息这条不走 queryRenderer（会话在主进程的 sessions 表里，跟界面开没开无关），
    // 所以这里得单独推一条 —— 不推的话，手机发过消息的节点在画布上毫无表示，
    // 而你回到电脑前唯一能知道发生过什么的地方就只剩手机面板里的留痕列表了
    mainWindow()?.webContents.send('phone:touched', sid)
    return sendReplyOf(r, tm)
  }

  // ── 上传附件（2026-10-27，docs/superpowers/specs/2026-10-27-phone-attach-and-copy-design.md）────────
  // 写操作（WRITE_ACTIONS：只读档拒）。分块收、收齐交给暂存区（同电脑拖文件那套凭证 / 大小判定），回附件 id / 名字 / 大小 / 种类，不回路径。
  // 能不能往这段对话传只在 session.ts 判（phoneCanAttach，同发消息那道）。留痕只在一个文件收齐 / 被拒时记一条，只记大小不记名字和内容
  if (action === 'uploadChunk') {
    const sid = typeof args.sessionId === 'string' ? args.sessionId : ''
    const can = phoneCanAttach(sid)
    // no-key：这段对话没有自己的暂存子目录（不是从画布节点起的），附件到不了 AI 手里，干脆不收
    if (!can.ok) return { code: can.error === 'gone' ? 404 : can.error === 'no-key' ? 409 : 403, body: { error: can.error } }
    const r = await uploads.chunk(can.key, args)
    const b = r.body as { attachment?: { size: number }; error?: string; reason?: string }
    if (b.attachment || r.code === 422) {
      audit.record({
        at: Date.now(), deviceId: dev.id, deviceName: dev.name, action,
        detail: b.attachment
          ? tm('errCore.phone.auditUpload', { sid: sid.slice(0, 8), kb: Math.ceil(b.attachment.size / 1024) })
          : tm('errCore.phone.auditUploadFail', { sid: sid.slice(0, 8), error: b.reason ?? b.error ?? '' }),
        outcome: b.attachment ? 'allowed' : undefined
      })
      hooks?.onClaim()
    }
    return r
  }
  // 叉掉还没发的附件：传了一半的丢掉上传；传完的删暂存副本。只能动这段对话自己的
  if (action === 'uploadDrop') {
    const sid = typeof args.sessionId === 'string' ? args.sessionId : ''
    const can = phoneCanAttach(sid)
    if (!can.ok) return { code: 404, body: { error: 'gone' } }
    const key = can.key
    if (typeof args.uploadId === 'string') uploads.drop(key, args.uploadId)
    if (typeof args.attachmentId === 'string') await getAttachmentService().release(key, [args.attachmentId])
    return { code: 200, body: { ok: true } }
  }

  if (action === 'answerCard') {
    const sid = typeof args.sessionId === 'string' ? args.sessionId : ''
    const cardId = typeof args.cardId === 'string' ? args.cardId : ''
    if (!sid || !cardId) return { code: 400, body: { error: tm('errCore.phone.missingSession') } }
    const bot = botOf(args)
    if (bot) {
      const card = pendingCardOf(botSessionOf(bot) ?? ''), no = botCardRefusal(card, args)
      const r = no ? botChatReplyOf({ ok: false, reason: no }, tm) : await askBotPane('botAnswer', bot, { cardId, status: args.status, answer: args.answer })
      const s8 = bot.conversationId.slice(0, 8)
      audit.record({ at: Date.now(), deviceId: dev.id, deviceName: dev.name, action, detail: r.code === 200 && card ? tm('errCore.phone.auditAnswerCard', { sid: s8, kind: card.kind }) : tm('errCore.phone.auditAnswerCardFail', { sid: s8, error: String(r.body.error) }), outcome: r.code === 200 ? 'allowed' : undefined })
      hooks?.onClaim()
      return r
    }
    // 花钱卡的操作口令（args.passcode）只在这一行交给 answerCardExternal 校验；不进留痕、不进回包、不进对话
    const r = answerCardExternal(sid, cardId, args.status, args.answer, args.passcode)
    const error = r.ok ? '' : r.error === 'expired' ? tm('errCore.phone.cardExpired')
      : r.error === 'desk-only' ? tm('errCore.phone.cardDeskOnly')
      : r.error === 'invalid' ? tm('errCore.phone.cardInvalid')
      : r.error === 'passcode-required' ? tm('errCore.phone.passRequired')
      : r.error === 'passcode-unset' ? tm('errCore.phone.passUnset')
      : r.error === 'passcode-bad' ? tm('errCore.phone.passBad')
      : r.error === 'passcode-locked' ? tm('errCore.phone.passLocked')
      : r.detail || tm('errCore.phone.cantSend')
    audit.record({
      at: Date.now(),
      deviceId: dev.id,
      deviceName: dev.name,
      action,
      detail: r.ok
        ? tm('errCore.phone.auditAnswerCard', { sid: sid.slice(0, 8), kind: r.kind })
        : tm('errCore.phone.auditAnswerCardFail', { sid: sid.slice(0, 8), error }),
      outcome: r.ok ? 'allowed' : undefined
    })
    hooks?.onClaim()
    // 口令类错误一律 400（不用 401：手机把 401 当「凭证失效，重新配对」），reason 带具体原因，retryMs = 还要锁多久
    if (!r.ok) return { code: r.error === 'expired' ? 409 : r.error === 'desk-only' ? 403 : 400, body: { error, reason: r.error, ...(r.retryMs ? { retryMs: r.retryMs } : {}) } }
    // 同 send：告诉渲染层「手机碰了这段会话」，画布上留个痕
    mainWindow()?.webContents.send('phone:touched', sid)
    return { code: 200, body: { ok: true } }
  }

  // ── 手机审批（竞品评审 G3，2026-11-02）：允许一次 / 拒绝 ─────────────────────────────
  //
  // 同 answerCard：**不走 queryRenderer**，审批的等待者与会话都在主进程。判断全在 session.ts 的 approveExternal
  // （只认这段对话此刻在等的那一项、团队 / 定时 / 助理会话不收、没有「本对话允许」（scope:'chat' 回 chat-allow-gone））；
  // 这里只管鉴权之后的留痕与回包。**写操作**（等于替你点了「允许」）——只读档不给；留痕记会话前 8 位、决定与范围，
  // **不记命令 / 路径原文**（它们在电脑上的审批卡里；留痕是「回来之后知道发生过什么」，不是把命令再存一份）。
  if (action === 'approve') {
    const sid = typeof args.sessionId === 'string' ? args.sessionId : ''
    if (!sid) return { code: 400, body: { error: tm('errCore.phone.missingSession') } }
    const r = approveExternal(sid, args.approvalId, args.decision, args.scope)
    const error = r.ok ? '' : r.error === 'expired' ? tm('errCore.phone.approvalExpired')
      : r.error === 'desk-only' ? tm('errCore.phone.approvalDeskOnly')
      : r.error === 'chat-allow-gone' ? tm('errCore.phone.approveChatGone')
      : tm('errCore.phone.approvalInvalid')
    audit.record({
      at: Date.now(),
      deviceId: dev.id,
      deviceName: dev.name,
      action,
      detail: r.ok
        ? tm('errCore.phone.auditApprove', { sid: sid.slice(0, 8), what: tm(r.decision === 'deny' ? 'errCore.phone.approveDeny' : 'errCore.phone.approveOnce') })
        : tm('errCore.phone.auditApproveFail', { sid: sid.slice(0, 8), error }),
      outcome: r.ok ? 'allowed' : undefined
    })
    hooks?.onClaim()
    if (!r.ok) return { code: r.error === 'expired' ? 409 : r.error === 'desk-only' ? 403 : 400, body: { error, reason: r.error } }
    mainWindow()?.webContents.send('phone:touched', sid)
    return { code: 200, body: { ok: true } }
  }

  // ── 操作共用队列（P1b，2026-10-23）：调整方向 / 取消一条 / 继续 / 仍然发送 / 停止 ─────────────
  //
  // 同 send / answerCard：**不走 queryRenderer**，队列在主进程（session.ts），跟画布滚到哪儿无关。
  // 判断全在 session.ts（只读会话 D5、回应不能取消、停止 = 暂停 + 打断这一轮、取消手机排的把原话交回）；
  // 取参、分派、码映射在 queueAction.ts（有单测），这里只留痕与回包。
  // **留痕只记动作与会话前 8 位，不记正文**——取消那条的原话连前 40 字也不进（它在回包的 text 里交回手机，不经留痕）
  const stopping = action === 'stop' ? botOf(args) : null
  if (stopping) {
    // 没有活着的会话就没有可停的，也别为了停去打开一个窗格
    const r = botSessionOf(stopping) ? await askBotPane('botStop', stopping, {}) : { code: 200, body: { ok: true } as Record<string, unknown> }
    const at = { sid: stopping.conversationId.slice(0, 8), op: tm(QUEUE_OP_KEY.stop) }
    audit.record({ at: Date.now(), deviceId: dev.id, deviceName: dev.name, action, detail: r.code === 200 ? tm('errCore.phone.auditQueue', at) : tm('errCore.phone.auditQueueFail', { ...at, error: String(r.body.error) }), outcome: r.code === 200 ? 'allowed' : undefined })
    hooks?.onClaim()
    return r
  }
  if (isQueueAction(action)) {
    const run = runQueueAction(action, args, { steer: queueSteerExternal, cancel: queueCancelExternal, resume: queueResumeExternal, force: queueForceExternal, stop: stopExternal })
    if (!run) return { code: 400, body: { error: tm('errCore.phone.missingSession') } }
    const fail = run.r.ok ? null : queueErrorReply(run.r.error, tm)
    const op = tm(QUEUE_OP_KEY[action])
    audit.record({
      at: Date.now(),
      deviceId: dev.id,
      deviceName: dev.name,
      action,
      detail: fail
        ? tm('errCore.phone.auditQueueFail', { sid: run.sid.slice(0, 8), op, error: fail.body.error })
        : tm('errCore.phone.auditQueue', { sid: run.sid.slice(0, 8), op }),
      outcome: fail ? undefined : 'allowed'
    })
    hooks?.onClaim()
    if (fail) return fail
    // 同 send：画布上留个痕
    mainWindow()?.webContents.send('phone:touched', run.sid)
    // 取消手机自己排的那条：原话交回手机，放回它的输入框（D4）
    return { code: 200, body: { ok: true, ...(run.r.ok && run.r.text !== undefined ? { text: run.r.text } : {}) } }
  }

  // ── 推送登记（2026-10-21，契约 docs/phone/推送-接口契约.md）──────────────────
  //
  // 手机交出推送令牌，拿回这台手机专用的钥匙。**钥匙只经这条端到端通道交出去**（局域网 TLS / 隧道里的端到端 TLS；
  // 明文口上的网页版不会来调，它没有通知扩展）。登记是写操作（让电脑往外推东西），只读档拒；注销总是放行。
  // 留痕只记「登记 / 注销」与环境、类别，不记令牌。
  if (action === 'pushRegister' || action === 'pushUnregister') {
    const push = hooks?.push
    if (!push) return { code: 503, body: { error: 'not-ready' } }
    // **钥匙不走明文口**：局域网明文口（给网页版的）上同一个 Wi-Fi 的人能抓包。App 走的是 TLS 口 / 隧道
    if (action === 'pushRegister' && !(req.socket as { encrypted?: boolean }).encrypted) return { code: 403, body: { error: 'tls-only' } }
    if (action === 'pushUnregister') {
      push.unregister(dev.id)
      audit.record({ at: Date.now(), deviceId: dev.id, deviceName: dev.name, action, detail: tm('errCore.phone.auditPushOff') })
      hooks?.onClaim()
      return { code: 200, body: { data: { ok: true } } }
    }
    const r = push.register(dev.id, args)
    if (!r.ok) return { code: 400, body: { error: 'bad-args' } }
    // 留痕只记**校验后的** env / kinds（push.ts 的 parseRegisterArgs 白名单过的）：手机原样传来的是任意长度的任意字符串，不能进留痕
    audit.record({ at: Date.now(), deviceId: dev.id, deviceName: dev.name, action, detail: tm('errCore.phone.auditPushOn', { env: r.env, kinds: r.kinds.join('/') || '-' }) })
    hooks?.onClaim()
    return { code: 200, body: { data: { keyId: r.keyId, key: r.key, push: r.push } } }
  }

  // 读一个会话最近的对话。**不走 queryRenderer**，理由同 send：
  // 对话内容在渲染层只活在那个组件里，而画布会把视口外的面板裁掉。
  // 主进程手里有完整事件流，摘要就留在那儿（transcript.ts，两层上限）。
  if (action === 'transcript') {
    const sid = typeof args.sessionId === 'string' ? args.sessionId : ''
    // 历史键 = 画布节点上那段对话的存档名（collect.ts 给的 chatId ?? 节点 id）。
    // 有它就把电脑上落盘的记录一起给 —— 没启动的旧对话也看得到以前聊过什么。
    // 文件名由 safeHistoryKey 过滤（agentHistory.fileOf），带 ../ 的进不来
    const hk = typeof args.historyKey === 'string' ? args.historyKey : ''
    if (!sid && !(hk && args.kind !== 'terminal')) return { code: 400, body: { error: tm('errCore.phone.missingSession') } }
    // **AI 对话和终端走同一个动作。** 手机上它们是同一件事（「这个东西在说什么」），
    // 分成两个接口只会让手机端多一处判断，而判断错了就是白屏。
    // 谁是谁按 kind 分：AI 对话读事件流摘要，终端读原始输出的尾巴。
    if (args.kind === 'terminal') {
      // **终端的 sessionId 其实是 ptyId** —— 会话列表里那个字段对终端就是 ptyId
      //（collect.ts 的 slotOf 对 terminal 返回 p.ptyId）。
      // 这条 API 不纠正它：改字段名要动手机端和采集层两处，
      // 而这里只要按 kind 分流就够了。
      // 只发变了的（transcriptDelta.ts）：终端输出没动时手机拿到的只是 same
      return {
        code: 200,
        body: deltaBody({ data: readTermTail(sid, 300).map((t) => ({ role: 'assistant', text: t, at: 0 })), partial: '' }, args)
      }
    }
    return {
      code: 200,
      // 只发变了的（2026-10-21，transcriptDelta.ts）：手机带上上次的 rev，这 40 条没变就不再整段发；半句只发新增的那截。
      // 不带 rev 的（旧 App、刚打开对话）回包和以前一样，只多一个 rev
      body: deltaBody(sid
        // 征询卡（2026-10-21）：卡片记录换成手机能画、能答的样子（phone/cards.ts）；data 每项仍有 role / text / at，旧 App 照旧能读
        ? { data: toPhoneEntries(mergeForPhone(hk ? readHistoryForPhone(hk) : null, readTranscript(sid, 40), 40, readCardStates(sid)), { pendingId: pendingCardOf(sid)?.id, owner: sessionOwnerOf(sid) }), partial: readPartial(sid), busy: isSessionBusy(sid), activity: phoneActivity(sid) }
        : { data: toPhoneEntries(mergeForPhone(readHistoryForPhone(hk), []), {}), partial: '', busy: false, activity: '' }, args)
    }
  }

  // 对话与电脑同源（2026-10-22，docs/superpowers/specs/2026-10-21-phone-chat-parity-design.md 5.3）。不记留痕（同 transcript，见 audit.ts）。
  // **只管 AI 对话**：kind === 'terminal' 回 400（单独的错误），终端留在 transcript。回包怎么拼、before / since 怎么认都在 chatAction.ts（有单测），这里只取数
  // Paired read with a second authorization check after waiting. No writes or draft ACK.
  if (action === 'chatWait') {
    const t = chatTargetOf(args)
    if ('error' in t || !t.sid || typeof args.wake !== 'string' || !args.wake || args.wake.length > 80)
      return { code: 400, body: { error: 'bad-cursor' } }
    const reason = await phoneChatWake.wait(dev.id, t.sid, args.wake, signal)
    const now = hooks?.getState()
    if (!now || !findDevice(now, sha256(token))) return { code: 401, body: { error: 'unauthorized' } }
    if (reason === 'limited' || reason === 'closed') return { code: 429, body: { error: 'wait-unavailable' } }
    if (reason !== 'changed') return { code: 200, body: { changed: false } }
    const inline = wakeBodyEnabled() && !hasReturnedForPhone(t.sid)
      ? waitReadArgs(args, t.sid, phoneChatWake.owns(t.sid, args.wake), chatSync.accepts(t.key, args.since)) : null
    const page = inline ? readChatReply(inline, t, true)?.body : null
    return { code: 200, body: changedReply(page, typeof args.since === 'number' ? args.since : 0) }
  }
  if (action === 'chat') {
    const target = chatTarget(args)
    if ('error' in target) return { code: 400, body: { error: tm(target.error === 'terminal' ? 'errCore.phone.chatTerminal' : 'errCore.phone.missingSession') } }
    return readChatReply(args, target, false)!
  }
  // ── 模型键（2026-10-28，docs/superpowers/specs/2026-10-28-phone-model-key-design.md）──────────────
  // 都不走 queryRenderer 取会话事实（会话在主进程）；只有「没启动的对话起会话会用哪个 CLI」与 Logo 素材要问渲染层（它有画布状态 / 打包资源）。
  // chatParams / brands 是读（只读档也给、不留痕）；setParams 是写（留痕只记「改了」+ 会话前 8 位，不记模型名）
  if (action === 'chatParams') {
    const tgt = parseTarget(args)
    if (!tgt) return { code: 400, body: { error: tm('errCore.phone.missingTarget') } }
    try {
      if ('sessionId' in tgt) {
        const v = await readPhoneParams(tgt.sessionId)
        return v ? { code: 200, body: v } : paramsErrorReply('gone', tm)
      }
      const plan = (await queryRenderer('startPlan', tgt)) as { ok: boolean; cli?: string; error?: string } | null
      if (!plan?.ok || !plan.cli) return { code: 400, body: { error: plan?.error ?? tm('errCore.phone.cantStart'), reason: 'no-cli' } }
      return { code: 200, body: await readPhoneParamsFor(plan.cli) }
    } catch (e) {
      return { code: 503, body: { error: e instanceof Error ? e.message : String(e) } }
    }
  }
  if (action === 'setParams') {
    const p = parseSetParams(args)
    if (!p) return { code: 400, body: { error: tm('errCore.phone.missingSession') } }
    const r = await phoneSetParamsExternal(p.sid, p.patch)
    const sid8 = p.sid.slice(0, 8)
    audit.record({
      at: Date.now(), deviceId: dev.id, deviceName: dev.name, action,
      detail: r.ok ? tm('errCore.phone.auditSetParams', { sid: sid8 }) : tm('errCore.phone.auditSetParamsFail', { sid: sid8, error: paramsErrorReply(r.error, tm).body.error }),
      outcome: r.ok ? 'allowed' : undefined
    })
    hooks?.onClaim()
    if (!r.ok) return paramsErrorReply(r.error, tm)
    return { code: 200, body: { ok: true, model: r.model, effort: r.effort } }
  }
  // 额度（2026-10-29）：读，只读档也给、不留痕。数据是电脑端额度条同一份快照，hot 在电脑算好；不走 queryRenderer（快照在主进程）
  if (action === 'quota') {
    return { code: 200, body: buildPhoneQuota(getQuotaSnapshot(), Date.now()) }
  }
  // 知识库只读（2026-11-03）：主进程直接读，不走渲染层；只认库 id，凭证内容再拦一道（同手机读画布文件）
  if (action === 'wikiBases' || action === 'wikiOpen' || action === 'wikiRead' || action === 'wikiSearch') {
    const r = await handlePhoneWiki(action, args, { readBases: () => readWikiBases(), refuse: (p) => phoneRefuse(p, refuseCtx()) !== null })
    return r.code === 200 ? { code: 200, body: { data: r.body } } : r // 成功包一层 data（同其它读动作），错误原样（手机按状态码分类）
  }
  // 手机上的个人助理（2026-11-03，P-A）：列对话 / 切换新开 / 发首条。**助理同一时刻只有一个对话**，手机与电脑共用——切换在一轮进行中被拒（busy），见 asstChat.ts。
  // asstFile / asstSendCards / asstSendDecide 在白名单里但后续任务才做：先明确回 501，不落进下面的通用渲染层路径
  // 助理记忆页（P-B）：主进程直接读写记忆库；敏感条目未解锁不给标题 / 正文，解锁许可只在内存里按设备记（见 asstMemory.ts 文件头）
  if (MEM_ACTIONS.includes(action)) {
    const store = getMemoryStore()
    const r = await handleAsstMemory(action, args, {
      now: Date.now,
      overview: () => (store ? buildOverview(store, assistantRoot()) : null),
      approve: (id) => store!.approve(id),
      discard: (id) => store!.discard(id),
      forget: (slug, mode) => store!.forget(slug, mode),
      unlockedUntil: () => asstUnlocks.get(dev.id) ?? 0,
      setUnlockedUntil: (t) => { asstUnlocks.set(dev.id, t) },
      changed: broadcastAssistantChanged
    })
    // 留痕：只记动作，不记标题 / 正文 / slug / id（成功才记）
    if (r.code === 200 && action !== 'asstMemory') {
      const key = action === 'asstUnlock' ? 'errCore.phone.auditAsstUnlock' : action === 'asstForget' ? 'errCore.phone.auditAsstForget' : args.action === 'keep' ? 'errCore.phone.auditAsstMemKeep' : 'errCore.phone.auditAsstMemDrop'
      audit.record({ at: Date.now(), deviceId: dev.id, deviceName: dev.name, action, detail: tm(key), outcome: 'allowed' })
      hooks?.onClaim()
    }
    return r.code === 200 ? { code: 200, body: r.body } : r
  }
  // 助理提醒卡（P-C）：只管助理建的定时任务，读 / 启用 / 暂停 / 不要 / 改时间（见 asstRemind.ts 文件头）；留痕只记动作与任务 id 前 6 位
  if (REMIND_ACTIONS.includes(action)) {
    const r = await handleAsstRemind(action, args, {
      tasks: () => phoneReminderTasks(),
      enable: (id) => phoneReminderAct('enable', id),
      pause: (id) => phoneReminderAct('pause', id),
      drop: (id) => phoneReminderAct('drop', id),
      setWhen: (id, w) => phoneReminderAct('setWhen', id, w),
      changed: () => {}
    })
    if (r.code === 200 && action === 'asstReminderAct') {
      const key = args.op === 'enable' ? 'errCore.phone.auditAsstRemEnable' : args.op === 'pause' ? 'errCore.phone.auditAsstRemPause' : args.op === 'drop' ? 'errCore.phone.auditAsstRemDrop' : 'errCore.phone.auditAsstRemWhen'
      audit.record({ at: Date.now(), deviceId: dev.id, deviceName: dev.name, action, detail: tm(key, { id: String(args.id ?? '').slice(0, 6) }), outcome: 'allowed' })
      hooks?.onClaim()
    }
    return r.code === 200 ? { code: 200, body: r.body } : r
  }
  // 助理的定时任务汇报（P-D）：只读副本 + 标已读；回包不含绝对路径（见 asstReports.ts 文件头）
  if (REPORT_ACTIONS.includes(action)) {
    const r = await handleAsstReports(action, args, {
      view: () => (getMemoryStore() ? listScheduleReports(assistantRoot()) : null),
      readResult: (p) => {
        const real = resolveAssistantFile(assistantRoot(), p) // 只认助理目录里的真实文件（files/ 与 定时任务/）
        if (!real) return null
        try { return fs.readFileSync(real, 'utf8').slice(0, 250_000) } catch { return null }
      },
      markSeen: (ids) => markReportsSeen(assistantRoot(), ids),
      changed: broadcastReportsChanged
    })
    if (r.code === 200 && action === 'asstReportsSeen') {
      audit.record({ at: Date.now(), deviceId: dev.id, deviceName: dev.name, action, detail: tm('errCore.phone.auditAsstReportsSeen'), outcome: 'allowed' })
    }
    return r.code === 200 ? { code: 200, body: r.body } : r
  }
  if (ASST_ACTIONS.includes(action)) {
    const r = await handleAsstChat(action, args, {
      root: () => (getMemoryStore() ? assistantRoot() : null),
      refuse: (p) => phoneRefuse(p, refuseCtx()) !== null,
      listHistory: (cwd) => listAgentHistory(cwd),
      current: async () => (await queryRenderer('assistantCurrent', {}).catch(() => null)) as Awaited<ReturnType<Parameters<typeof handleAsstChat>[2]['current']>>,
      running: (sid) => agentSessionTurnInFlight(sid),
      switchChat: async (a) => ((await queryRenderer('assistantSwitch', a).catch((e: unknown) => ({ ok: false, error: e instanceof Error ? e.message : String(e) }))) ?? { ok: false, error: 'renderer-not-ready' }) as { ok: boolean; error?: string },
      mentionables: async () => (await queryRenderer('assistantMentionables', {})) as MentionChat[],
      sendCards: () => getSendService().viewsAsync(),
      sendDecide: (id, a) => getSendService().decide(id, a),
      startChat: async (message, params, mentions) => ((await queryRenderer('assistantPhoneStart', { message, params, mentions }).catch((e: unknown) => ({ ok: false, error: e instanceof Error ? e.message : String(e) }))) ?? { ok: false, error: 'renderer-not-ready' }) as { ok: boolean; sessionId?: string; error?: string; reason?: string }
    })
    // 留痕只记「切换 / 新开了一段」或「发了第一条（字数）」，不记内容、不记存档名全称
    // ensure（电脑还没有助理面板时手机让它打开）不算「切换」，不记（之前会记成「切换了助理对话（undefine）」）
    if (action === 'asstStart' && r.code === 200 && args.ensure === undefined) {
      const sw = args.fresh === true || typeof args.key === 'string'
      const first = typeof args.message === 'string'
      audit.record({
        at: Date.now(), deviceId: dev.id, deviceName: dev.name, action,
        detail: first ? tm('errCore.phone.auditAsstFirst', { n: (args.message as string).length }) : tm('errCore.phone.auditAsstSwitch', { k: args.fresh === true ? tm('errCore.phone.asstNew') : String(args.key).slice(0, 8) }),
        outcome: 'allowed'
      })
      if (sw || first) hooks?.onClaim()
      // 起会话那条路不推 user.message（同上面 send 的「还没启动的对话」那支）：补记一笔，不然手机上「我说的那句」不见了，AI 回复要十几秒后才来
      const sid = (r.body as { data?: { sessionId?: string | null } }).data?.sessionId
      if (first && typeof sid === 'string' && sid) noteExternalFirstMessage(sid, (args.message as string).trim())
    }
    // 点代发确认卡：只记卡 id 前缀与发送 / 不发（不记原文、目标名）；成不成都记——真的发到别的对话里去了，回到电脑前要看得见
    if (action === 'asstSendDecide' && r.code === 200) {
      audit.record({ at: Date.now(), deviceId: dev.id, deviceName: dev.name, action, detail: tm(args.action === 'send' ? 'errCore.phone.auditAsstSendYes' : 'errCore.phone.auditAsstSendNo', { c: String(args.id).slice(0, 8) }), outcome: 'allowed' })
      hooks?.onClaim()
    }
    // 读助理文件：只记第一块（打开了一个助理文件），不记文件名 / id / 路径（同 file / wikiRead）
    if (action === 'asstFile' && r.code === 200 && args.id !== undefined && !(typeof args.offset === 'number' && args.offset > 0)) {
      audit.record({ at: Date.now(), deviceId: dev.id, deviceName: dev.name, action, detail: tm('errCore.phone.auditAsstFile'), outcome: 'allowed' })
    }
    return r.code === 200 ? { code: 200, body: r.body } : r
  }
  if (action === 'brands') {
    const ids = parseBrandIds(args)
    if (!ids) return { code: 400, body: { error: tm('errCore.phone.missingTarget'), max: BRANDS_MAX } }
    try {
      const d = await queryRenderer('brands', { ids })
      return { code: 200, body: d && typeof d === 'object' ? d : {} }
    } catch (e) {
      return { code: 503, body: { error: e instanceof Error ? e.message : String(e) } }
    }
  }
  if (action === 'chatAssets') {
    try { return await listChatAssets(args, assetDeps(dev.id)) } catch (e) { return { code: 503, body: { error: e instanceof Error ? e.message : String(e) } } }
  }
  if (action === 'chatCode' || action === 'chatCodeDiff' || action === 'chatPlan' || action === 'chatCrew' || action === 'chatPlugins' || action === 'chatTerm') {
    try { return await chatPage(action, args, dev.id) } catch (e) {
      console.error(`[phone] ${action}：${e instanceof Error ? e.message : String(e)}`)
      return { code: 503, body: { error: 'unavailable' } }
    }
  }
  if (action === 'execDetail') {
    const target = chatTarget(args)
    if ('error' in target) return { code: 400, body: { error: tm(target.error === 'terminal' ? 'errCore.phone.chatTerminal' : 'errCore.phone.missingSession') } }
    const execId = typeof args.execId === 'string' ? args.execId : ''
    if (!execId) return { code: 400, body: { error: tm('errCore.phone.missingSession') } }
    const e = findExec(mergedFor(target.sid, target.hk).m.turns, execId)
    if (!e) return { code: 404, body: { error: 'not-found' } }
    // 调用指向敏感文件（.env / 私钥 / 凭证目录…）的内容不给手机，同手机读文件那套规则（phoneRefuse）。相对路径按会话目录解，只有历史的对话按名字看。
    // 已知限制：Bash 命令里的 `cat .env` 之类认不出路径，拦不住
    const cwd = target.sid ? planCardSessionForHost(target.sid)?.cwd : undefined
    return { code: 200, body: { data: detailBody(e, { t: tm as PhoneViewDeps['t'], plugins: pluginsLite(), refuse: (p) => phoneRefuseExecPath(p, cwd, refuseCtx()) }) } }
  }
  // 对话里 AI 返回的图（2026-10-26）：只按哈希名、只认这段对话引用过的那几张（findChatImage），读的是电脑自己的内容寻址图片库
  //（chatImageStore：路径由名字推出、不跟符号链接、按哈希核对内容）。thumb 给缩略图，不给 = 原图（≤ 2MB，存图时就限了）。读操作，不记留痕
  if (action === 'chatImage') {
    const target = chatTarget(args)
    if ('error' in target) return { code: 400, body: { error: tm(target.error === 'terminal' ? 'errCore.phone.chatTerminal' : 'errCore.phone.missingSession') } }
    const im = findChatImage(mergedFor(target.sid, target.hk).m.turns, typeof args.name === 'string' ? args.name : '')
    if (!im) return { code: 404, body: { error: 'not-found' } }
    let bytes: Buffer
    try { bytes = chatImageStore.read(im) } catch { return { code: 404, body: { error: 'read-failed' } } } // 读的同时核对了哈希
    if (args.thumb) {
      const g = guardChatImageFile(chatImageName(im) ?? '')
      const small = g.ok && g.path ? await thumbOfFile(g.path) : null
      return small ? { code: 200, body: { kind: 'image', dataUrl: small } } : { code: 415, body: { error: 'no-thumb' } }
    }
    return { code: 200, body: { kind: 'image', dataUrl: `data:${im.mimeType};base64,${bytes.toString('base64')}` } }
  }

  // ── 手机上的插件面板（2026-11-11，P1；设计 docs/reports/2026-11-11-plugin-panel-mobile-design.html）────
  //
  //   壳页 GET /panel  →  panelOpen（拿会话号 + 取面板文档的一次性票）  →  <iframe> GET /panel/doc
  //        面板 postMessage  →  壳页  →  panelRpc  →  电脑上现成的面板宿主（pluginHost 的 phonePanel*）
  //
  // **闸门都在 pluginHost 那一段**（声明过 mobile 才给开、只认开它的那台设备、方法过最小集、项目路径在电脑这侧查）；
  // 这里只管三件事：谁在说话（dev 已鉴权）、记一笔留痕、把票发出去。
  // 五个动作全在 WRITE_ACTIONS 里（E3＝只读档完全不开面板），所以这里不用再判一次只读档。
  if (PANEL_ACTIONS.includes(action)) {
    const lang = currentLangValue()
    if (action === 'panelList')
      return { code: 200, body: { data: { panels: phoneMobilePanels(listPlugins().map((p) => localizePlugin(p, lang))) } } }
    if (action === 'panelOpen') {
      const r = await phonePanelOpen({ deviceId: dev.id, pluginId: String(args.pluginId ?? ''), panelId: String(args.panelId ?? ''), projectId: args.projectId })
      // 成不成都记：「手机上打开了某个插件的面板」是回到电脑前要看得见的事
      audit.record({
        at: Date.now(), deviceId: dev.id, deviceName: dev.name, action,
        detail: r.ok ? tm('errCore.phone.auditPanelOpen', { plugin: r.pluginName, panel: r.panelId }) : tm('errCore.phone.auditPanelOpenFail', { error: r.error }),
        ...(r.ok ? { outcome: 'allowed' as const } : {})
      })
      hooks?.onClaim()
      if (!r.ok) return { code: 400, body: { error: r.error } }
      // 一次性票：iframe 的 src 带不了 Authorization 头，取面板文档就靠这张票（panelTickets.ts）
      return { code: 200, body: { data: { session: r.session, ticket: panelTickets.issue(dev.id, r.session), title: r.title, pluginId: r.pluginId, pluginName: r.pluginName, panelId: r.panelId, version: r.version, projectId: r.projectId, projectName: r.projectName, icon: r.icon, iconMono: r.iconMono } } }
    }
    if (action === 'panelRpc') {
      const method = String(args.method ?? '')
      const r = await phonePanelRpc({ deviceId: dev.id, session: args.session, method, params: args.params, view: args.view })
      // 留痕只记「调了哪个插件的哪个工具」与「被拒的方法」—— 参数与返回不记（面板里过的是业务数据）
      if (method === 'tools/call') {
        const tool = String((args.params as { name?: unknown } | undefined)?.name ?? '').slice(0, 60)
        audit.record({ at: Date.now(), deviceId: dev.id, deviceName: dev.name, action, detail: tm('errCore.phone.auditPanelTool', { tool }), ...(r.ok ? { outcome: 'allowed' as const } : {}) })
        hooks?.onClaim()
      } else if (!r.ok && r.code === JSONRPC_METHOD_NOT_FOUND) {
        audit.record({ at: Date.now(), deviceId: dev.id, deviceName: dev.name, action, detail: tm('errCore.phone.auditPanelRefused', { method: method.slice(0, 40) }), outcome: 'denied' })
        hooks?.onClaim()
      }
      // 面板那边收的是 JSON-RPC：成功回 result，失败回 code+error，由壳页原样包成 JSON-RPC 响应
      return r.ok ? { code: 200, body: { data: { result: r.result } } } : { code: 200, body: { data: { error: { code: r.code, message: r.error } } } }
    }
    if (action === 'panelPoll') {
      const r = phonePanelPoll({ deviceId: dev.id, session: args.session })
      return r.ok ? { code: 200, body: { data: { notices: r.notices ?? [] } } } : { code: 410, body: { error: r.error ?? 'gone' } }
    }
    // ── 面板把一句话交给 AI 对话（P2，2026-11-12；电脑上那条是 panel/chat.send）──
    // **对话由用户在手机上选**（壳页弹层列的是这个项目里已启动的 AI 对话）——手机证明不了「焦点 + 真实点击」，
    // 就用「每次都要用户看着原文点一次」来顶那道闸。这里再核一遍：面板有资格发、对话真在这个项目里、文本清洗限长、限频。
    if (action === 'panelChatSend') {
      const gate = phonePanelSendGate({ deviceId: dev.id, session: args.session })
      if (!gate.ok) return { code: 403, body: { error: gate.error } }
      const now = Date.now()
      if (!chatSendGapOk(gate.lastSend, now)) return { code: 429, body: { error: tm('errPlugin.host.phoneChatTooFast') } }
      const body = chatSendTextOf({ text: args.text })
      if (!body.ok) return { code: 400, body: { error: body.error } }
      // 目标对话必须在**这块面板所属的项目**里（手机报的 sessionId 不作数，按电脑上那条会话的 cwd 核）
      const sid = typeof args.sessionId === 'string' ? args.sessionId : ''
      const live = sid ? planCardSessionForHost(sid) : null
      const root = live ? guardDir(projectRootOf(live.cwd)) : null
      if (!live || !root?.ok || root.path !== gate.cwd) return { code: 400, body: { error: tm('errPlugin.host.phoneChatTarget') } }
      const finalText = chatSendFinalText(gate.pluginTitle, body.value)
      const r = enqueueExternal(sid, finalText)
      audit.record({
        at: now, deviceId: dev.id, deviceName: dev.name, action,
        detail: tm(r.ok ? 'errCore.phone.auditPanelChat' : 'errCore.phone.auditPanelChatFail', { plugin: gate.pluginName, n: body.value.length, error: r.ok ? '' : String(r.error) }),
        ...(r.ok ? { outcome: 'allowed' as const } : {})
      })
      hooks?.onClaim()
      if (!r.ok) return sendReplyOf(r, tm)
      phonePanelMarkSent({ deviceId: dev.id, session: args.session, at: now })
      return { code: 200, body: { data: { delivery: r.released ? 'sent' : 'queued', position: r.position ?? 0 } } }
    }

    // ── 面板在项目里新开一条接好本插件的对话（P3；电脑上那条是 panel/chat.open）──
    // 壳页先让用户确认（手机证明不了「真实点击」），这里再核一遍资格；真正建节点由渲染层那条 openPluginChat 做
    //（和电脑上点「开始」同一条路：新节点接好插件、预填 defaultPrompt、**不自动发送、不启动进程**）
    if (action === 'panelChatOpen') {
      const gate = phonePanelChatOpenGate({ deviceId: dev.id, session: args.session })
      if (!gate.ok) return { code: 403, body: { error: gate.error } }
      let r: { ok?: boolean; error?: string } | null = null
      try { r = (await queryRenderer('panelChatOpen', { pluginId: gate.pluginId, projectId: gate.projectId })) as { ok?: boolean; error?: string } | null }
      catch (e) { return { code: 503, body: { error: e instanceof Error ? e.message : String(e) } } }
      audit.record({
        at: Date.now(), deviceId: dev.id, deviceName: dev.name, action,
        detail: tm(r?.ok ? 'errCore.phone.auditPanelChatOpen' : 'errCore.phone.auditPanelChatOpenFail', { plugin: gate.pluginId.replace(/^eas:/, ''), error: r?.ok ? '' : String(r?.error ?? '') }),
        ...(r?.ok ? { outcome: 'allowed' as const } : {})
      })
      hooks?.onClaim()
      return r?.ok ? { code: 200, body: { data: { ok: true } } } : { code: 400, body: { error: r?.error ?? 'failed' } }
    }

    // ── 面板里那个会花钱的按钮：在手机上输操作口令授权（P4，2026-11-12）──
    // 口令走的是手机 ↔ 电脑那条已鉴权的 TLS（同 2026-11-02 手机批花钱卡），**校验在电脑、不进回应 / 留痕 / 对话**；
    // 开出来的授权只属于这块面板、这台设备、这几分钟（不是 AI 那个全局窗口）
    if (action === 'panelPayAuth') {
      const minutes = GRANT_MINUTES.find((m) => m === args.minutes) ?? GRANT_MINUTES[0]
      const r = phonePanelPayAuth({ deviceId: dev.id, session: args.session, passcode: args.passcode, minutes }, (code) => spendAuth().verify(code))
      // 留痕：记「授权 / 没授权成」与分钟数，**绝不记口令**
      audit.record({
        at: Date.now(), deviceId: dev.id, deviceName: dev.name, action,
        detail: tm(r.ok ? 'errCore.phone.auditPanelPay' : 'errCore.phone.auditPanelPayFail', { n: minutes, reason: r.ok ? '' : r.reason }),
        ...(r.ok ? { outcome: 'allowed' as const } : { outcome: 'denied' as const })
      })
      hooks?.onClaim()
      if (r.ok) return { code: 200, body: { data: { until: r.until, minutes } } }
      const code = r.reason === 'locked' ? 429 : r.reason === 'bad' ? 403 : 400
      return { code, body: { error: r.reason, ...(r.retryMs ? { retryMs: r.retryMs } : {}) } }
    }

    // panelClose：关掉就是关掉，没关上也不算错（手机可能重复发）；它名下还没兑的票一起作废
    const closed = phonePanelClose({ deviceId: dev.id, session: args.session })
    if (typeof args.session === 'string') panelTickets.dropSession(args.session)
    return { code: 200, body: { data: { closed: closed.ok } } }
  }

  // app 问「以后怎么找到你」。**已认证之后才给** —— 见 pairing.ts 那段注释
  if (action === 'endpoints') {
    const id = hooks?.getIdentity()
    if (!id) return { code: 503, body: { error: 'not-ready' } }
    // 经隧道来的这条请求（或它前面那条）可能刚让电脑去开局域网口，监听还没出结果：等它一下（通常几毫秒，最多 0.8 秒），
    // 好把新地址直接带回去。不等的话这次回的是空表，而 App 五分钟才问一次
    if (via === 'tunnel') await lanSettled(800)
    return {
      code: 200,
      body: {
        data: {
          // 在外面：隧道
          tunnelId: id.tunnelId,
          tunnelHost: st.tunnel.host || null,
          tunnelPort: st.tunnel.port || null,
          tunnelEnabled: st.tunnel.enabled,
          // 同一个 Wi-Fi：**只给实际在监听的那一个地址**（2026-11-27）；局域网口关着就给空表。
          // 原来给的是全部候选，想的是「让手机并发去试」——但电脑只在一个地址上听，别的候选试了也不通；
          // 更糟的是 App 只在「手里的地址不在表里」时才换，手里的地址还在候选里、电脑却没在上面听，它就一直不换、一直走隧道
          lan: boundLan(),
          securePort: boundPort ? securePort : 0,
          // 告诉 App：这台电脑会按需跟随（有人要用才在当前网络上开口），问地址也不进「手机做过什么」（audit.ts）。
          // 新版 App 只对说了这句的电脑在回头看局域网时按分钟问地址；旧电脑每问一次记一行，按分钟问会把 200 条留痕挤掉（独立评审 2026-11-27）
          lanFollow: true
        }
      }
    }
  }

  if (action === 'file') return readFile(args, dev.id)
  if (action === 'fileChunk') return readFileChunk(args, dev.id)

  try {
    // 动态（2026-10-21）：渲染层按电脑状态机标好三态，主进程再补「此刻在做什么 / 等的那张卡手机能不能答」，
    // 并算出通知负载 notices（给系统通知与 Apple Watch 留的口子，见 phone/status.ts）。data 里旧字段一个不动
    if (action === 'status') {
      const raw = (await queryRenderer(action, args)) as StatusView | null
      if (!raw || !Array.isArray(raw.waiting) || !Array.isArray(raw.running)) return { code: 200, body: { data: raw } }
      const { notices, ...data } = enrichStatus(raw, statusReplyDeps)
      // The foreground-only receipt includes actual reply text. Recheck pairing after awaiting the renderer.
      if (args.replyReceipts === 1 && (!hooks || !findDevice(hooks.getState(), sha256(token)))) return { code: 401, body: { error: 'unauthorized' } }
      const readyReply = readyReplyOf(args, notices, sid => {
        const view = readChatView(sid)
        return view ? { busy: view.busy || isSessionBusy(sid), completedSeq: readCompletedChatReplySeq(sid), turns: view.turns, transcript: readTranscript(sid, 8) } : null
      })
      // 新端没确认正文就绪的完成提醒仍可走系统推送兜底。旧端和其他提醒照旧。
      hooks?.push?.noteDelivered(dev.id, statusDeliveredKeys(args, notices))
      return { code: 200, body: { data, notices, ...(readyReply ? { readyReply } : {}) } }
    }
    const data = await queryRenderer(action, args)
    // 会话列表（2026-11-19，看板待办）：每行补「最新对话摘要」summary——渲染层够不着没挂载的对话，主进程按存档、桌面同一套口径算。纯新增字段，旧 App 忽略
    if (action === 'sessions') return { code: 200, body: { data: attachSummaries(data, lookupSummaries(historyKeysOf(data), readSummariesForPhone)) } }
    return { code: 200, body: { data } }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    // 渲染层没就绪 / 超时 → 503「电脑正忙」，不是 500。用户的下一步是重试，不是报 bug
    return { code: 503, body: { error: msg } }
  }
}

/** 电脑上点「允许」之后由 index.ts 塞进来的明文 token，等手机来取。
 *  **取走即清**，而且只在内存里 —— 明文永远不落盘。 */
let issuedToken: string | null = null
/** 配对领取凭据（见 pairClaim.ts） */
const claims = createClaimSlot()
/** 手机面板文档的一次性票（见 panelTickets.ts）：panelOpen 发，GET /panel/doc 兑，只在内存里 */
const panelTickets = createPanelTickets()
/** 撤销一台设备时把它的 `/asset` cookie 票一起作废（2026-11-13）。
 *  不做这一步的话：撤销之后那台手机的浏览器仍攥着一张有效票，**最长还能再读 12 小时的图片** ——
 *  「撤销」就不是撤销了。和推送令牌一起删是同一个道理。 */
export function dropAssetTickets(deviceId: string): void {
  phoneChatWake.revoke(deviceId)
  revokeTicketsFor(assetTickets, deviceId)
}

export function setIssuedToken(t: string): void {
  issuedToken = t
}
function takeIssuedToken(): string | null {
  const t = issuedToken
  issuedToken = null
  return t
}

/** 服务起来了没有。**不等于局域网口开着**（那个看 isLanOpen）：服务开着、局域网口关着是正常状态——
 *  电脑没连网、网络给的是公网地址、或者换了网络还没人要用（lanFollow.ts） */
export function isRunning(): boolean {
  return started
}

/** 局域网那两个口现在开着没有（明文口在听就算；TLS 口可能单独没起来，看 endpoint().securePort） */
export function isLanOpen(): boolean {
  return !!plain && boundPort > 0
}

/** 正在开：明文口建了、还没绑上（listen 是异步的）。这期间别再发起第二次，等它出结果 */
export function isLanOpening(): boolean {
  return !!plain && boundPort === 0
}

/** 现在监听的那个局域网地址，带网卡名；没开为空表。给 endpoints（告诉手机去哪找）和界面用 */
function boundLan(): LanCandidate[] {
  if (!isLanOpen()) return []
  return [{ name: lanList().find((c) => c.address === boundHost)?.name ?? '', address: boundHost }]
}

/** 各个口的落点；服务没起来返回 null。局域网口关着时 host 为空、port / securePort 为 0（隧道专用口照常）。
 *  **HTTPS 那个可能是 0 而明文口是好的** —— 起 TLS 失败不该连带把明文那条也拖垮（浏览器扫码是今天就在用的路径，不能为新功能陪葬）。 */
export function endpoint(): { host: string; port: number; securePort: number; tunnelPort: number } | null {
  if (!started) return null
  return isLanOpen() ? { host: boundHost, port: boundPort, securePort, tunnelPort } : { host: '', port: 0, securePort: 0, tunnelPort }
}

/** 一个请求怎么处理。**明文口和 TLS 口共用这一份** ——
 *  两份实现迟早分叉，而分叉的那一半就是没人测到的那一半。 */
/** 整台电脑同时在播的视频流计数（跨请求共享），上限见 phoneLimits */
const videoActive = { n: 0, max: PHONE_MAX_VIDEO_STREAMS }

/** GET / HEAD /media：视频流式（HTTP Range）。**鉴权、白名单、留痕和 /api 同一套**，再交给 mediaServe 判「能不能当视频发」。
 *  不走 handle()：那条是「收完请求体 → 回一个 JSON」，视频要流式写出 */
/** `GET /asset`：图片等静态资源（2026-11-13，P1）。和 `/media` 同一套门禁与留痕，区别在它给**缓存语义**。
 *
 *  为什么不复用 `file` 动作：那条把整份文件 base64 塞进 JSON 回包 —— 膨胀 1.33×、
 *  **没有 URL 所以浏览器缓存不了**、还整份进主进程内存。纯逻辑（取址、两档缓存、ETag）在 assetRoute.ts。
 *  视频不走这条（二进制 + Range 已经有 `/media`），这里撞见视频明说改走那边。 */
/** 静态资源路由（`/asset` / `/panel/data`）的「最近见到」更新：**按时间去抖**。
 *  `setState` 把落盘（store.ts 的 `writeFileSync`）和状态广播绑在一起，原来只在每次 `/api` 轮询上跑一次；
 *  静态资源是**按张**请求的，一屏缩略图十几张就是十几次主进程同步写盘 + 十几次 IPC 广播。
 *  「最近见到」本来也只精确到分钟级，15 秒一次足够；对话与等候的高频读也走同一个 15 秒闸。 */
const STATIC_TOUCH_GAP_MS = 15_000
function touchStatic(st: PhoneState, dev: { id: string; lastSeenAt: number }): void {
  const now = Date.now()
  if (now - (dev.lastSeenAt || 0) < STATIC_TOUCH_GAP_MS) return
  hooks?.setState(touch(st, dev.id, now))
}

async function handleAsset(req: http.IncomingMessage, res: http.ServerResponse, via: 'lan' | 'tunnel'): Promise<void> {
  const deny = (code: number, error: string): void => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(phoneJson({ error }))
  }
  const st = hooks?.getState()
  // 两种凭证都认：**Bearer 给能自己加头的客户端**（iOS 原生取图），
  // **cookie 票给 `<img src>`**（网页版；img 标签带不了 Authorization 头，见 assetTicket.ts）。
  const auth = req.headers['authorization']
  const token = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : ''
  const byTicket = deviceOfTicket(assetTickets, ticketFromCookie(req.headers.cookie), Date.now())
  const dev = st ? (token ? findDevice(st, sha256(token)) : byTicket ? st.devices.find((d) => d.id === byTicket) ?? null : null) : null
  if (!dev || !st) return deny(401, 'unauthorized') // 同 /api 与 /media：不区分原因
  touchStatic(st, dev)
  if (!isAllowed('asset', READ_ONLY)) return deny(403, 'not-allowed')

  await serveAsset(req, res, {
    via,
    locate: (t) => locateAsset(t, dev.id),
    guard: guardPath,
    refuse: (f) => phoneRefuse(f, refuseCtx()) !== null,
    thumb: thumbOfFile,
    maxImage: PHONE_MAX_IMAGE,
    tunnelMax: PHONE_IMAGE_TUNNEL_MAX,
    onServed: (t) => {
      // 看图就说看图 —— 原来复用的是 `/media` 那条「播放了一个视频」；对话附件不写 sha256 文件名，对用户没有意义
      audit.record({ at: Date.now(), deviceId: dev.id, deviceName: dev.name, action: 'asset', detail: t.kind === 'node' ? tm('errCore.phone.auditAssetNode', { node: t.nodeId.slice(0, 14) }) : tm('errCore.phone.auditAssetChat') })
      hooks?.onClaim()
    }
  })
}

/** 手机给的 id → 真实文件。**路径一律在这侧查**；own 的含义见 assetServe.ts */
async function locateAsset(t: AssetTarget, deviceId: string): Promise<{ path: string; own?: true } | { code: number; error: string }> {
  if (t.kind === 'handle') return openHandle(t.h, deviceId, assetDeps(deviceId))
  if (t.kind === 'node') {
    const found = (await queryRenderer('resolve', { projectId: t.projectId, nodeId: t.nodeId }).catch(() => null)) as { path: string; video?: boolean } | null
    if (!found) return { code: 404, error: 'not-in-frame' }
    return found.video ? { code: 415, error: 'use-media' } : { path: found.path } // 视频走 /media，别在这条路上整份发
  }
  const c = chatTargetOf({ sessionId: t.sessionId ? currentSessionId(t.sessionId) : undefined, historyKey: t.historyKey || undefined })
  if ('error' in c) return { code: 400, error: 'missing-session' }
  const { turns } = mergedFor(c.sid, c.hk).m
  if (t.kind === 'chat') {
    const im = findChatImage(turns, t.name), g = im ? guardChatImageFile(chatImageName(im) ?? '') : null
    return g?.ok && g.path ? { path: g.path, own: true } : { code: 404, error: 'not-found' }
  }
  const file = findUserImage(turns, t.id)
  if (!file) return { code: 404, error: 'not-found' }
  // 附件都在暂存区（应用数据目录里）；直接引用项目里原文件的，照项目文件的规矩过闸。软链按真实位置算
  try {
    const real = fs.realpathSync.native(file), rel = path.relative(fs.realpathSync.native(stagingRoot()), real)
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? { path: real, own: true } : { path: file }
  } catch { return { code: 404, error: 'read-failed' } }
}

const assetHandles = createHandles()
const phoneAssets = (): ReturnType<typeof conversationAssets> => withBotCrew(conversationAssets(), phoneBotCrew)
const offCanvas = (a: { projectId: string; sessionId?: string }): AssetScope | null => offCanvasScope(a, {
  bot: botSessionConversation, cwd: (sid) => planCardSessionForHost(sid)?.cwd, home: (id) => loadProjects().find((p) => p.id === id)?.path ?? ''
})
function assetDeps(deviceId: string): ChatAssetsDeps {
  return {
    async scope(a) {
      const now = { ...a, ...(a.sessionId ? { sessionId: currentSessionId(a.sessionId) } : {}) }
      return ((await queryRenderer('chatScope', now)) as AssetScope | null) ?? offCanvas(now)
    },
    store: phoneAssets(),
    refuse: (f) => phoneRefuse(f, refuseCtx()) !== null,
    handles: assetHandles,
    deviceId
  }
}

/** 对话里的「代码 / 进度 / 插件 / 终端」几页（2026-12-23）：归属同资产（scope 由渲染层推），各自的规矩在 chatCode / chatProgress / chatTools */
function chatPage(action: string, args: Record<string, unknown>, deviceId: string): Promise<Res> {
  const base = assetDeps(deviceId), store = phoneAssets(), t = tm as PhoneViewDeps['t'] & T
  const a: Record<string, unknown> = { ...args, ...(typeof args.sessionId === 'string' && args.sessionId ? { sessionId: currentSessionId(args.sessionId) } : {}) }
  const home = (id: unknown): string => loadProjects().find((p) => p.id === id)?.path ?? ''
  // 会话开在哪个窗口：归属校验与成员名单都按窗口分
  const sender = (sid: string | undefined, nodeId: string): number => (sid ? planCardSessionForHost(sid) : planCardNodeClaim(nodeId))?.senderId ?? -1
  const dock = async (x: { projectId: string; sessionId?: string }): Promise<ChatDock | null> => {
    const on = (await queryRenderer('chatDock', x)) as ChatDock | null, scope = on ? null : offCanvas(x)
    return on ?? (scope && { scope, attached: [], term: { ptyId: null, status: null, running: false } })
  }
  if (action === 'chatPlan') return chatPlan(a, { scope: base.scope, cards: planCards, sender })
  if (action === 'chatCrew')
    return chatCrew(a, {
      scope: base.scope, crew: (s) => store.crew(s), briefs: (sid, node) => listSessionBriefs(sender(sid, node)),
      cwd: home, trace: crewTraceOf, t
    })
  if (action === 'chatPlugins') return chatPlugins(a, { dock, usage: (s) => store.usage(s), plugins: () => listPlugins().map((p) => localizePlugin(p, currentLangValue())), panels: !READ_ONLY })
  if (action === 'chatTerm') return chatTerm(a, { dock, tail: readTermTail, roots: [home(a.projectId), os.homedir()] })
  const code: ChatCodeDeps = { scope: base.scope, refuse: base.refuse, store, refuseRel: (rel) => phoneRefuseExecPath(rel, home(a.projectId) || undefined, refuseCtx()) !== null, t }
  return action === 'chatCode' ? listChatCode(a, code) : chatCodeDiff(a, code)
}

/** 已经为哪些面板会话记过留痕（一块面板一行就够：一屏地图瓦片 4–9 张，每张都记会把留痕列表刷没用）。
 *  攒多了整张扔掉 —— 这只是去重，漏记一次顶多多出一行，不是闸门。 */
const panelDataLogged = new Set<string>()

// ── 手机上的插件面板：静态资源（2026-11-13，P2）────────────────────────────
// `GET /panel/data/<会话>/<相对路径>` —— 面板只读**自己插件**数据目录里的文件，和电脑上
// `eas-plugin://<会话>/data/<相对路径>` 是同一条通道、同一份 fs 实现（main/plugins/panelDataFile.ts）。
//
// 凭证：电脑上会话号在 origin 里，手机上所有面板共用一个源，所以**会话号进路径**（96 位随机、面板一关就失效）。
// iOS 走自定义 scheme，`passthrough` 会自动带 Bearer，在的话必须对得上这块面板的那台设备；
// 网页版的沙箱 iframe 里 `<img>` 带不了任何头（origin 是 null，`SameSite=Strict/Lax` 的 cookie 也发不出去），
// 那种情况下会话号就是全部凭证 —— 这也是为什么**没用 `SameSite=None`**：那等于让任何网站都能拿你的图去加载。
async function handlePanelData(req: http.IncomingMessage, res: http.ServerResponse, via: 'lan' | 'tunnel'): Promise<void> {
  const deny = (code: number, error: string): void => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(phoneJson({ error }))
  }
  const st = hooks?.getState()
  if (!st) return deny(401, 'unauthorized')
  const parsed = phonePanelDataPath((req.url ?? '/').split('?')[0])
  if (parsed === null || parsed === 'bad') return deny(400, 'bad-path')
  // 只认手机会话；电脑上开的面板会话号从 HTTP 口拿来一律查不到（phonePanelDataLookup 判 p.phone）
  const found = phonePanelDataLookup(parsed.session)
  if (!found) return deny(404, 'no-such-panel')
  const auth = req.headers['authorization']
  const token = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : ''
  if (token) {
    const d = findDevice(st, sha256(token))
    if (!d || d.id !== found.deviceId) return deny(401, 'unauthorized')  // 带了别人的令牌来读这块面板
  }
  const dev = st.devices.find((d) => d.id === found.deviceId)
  if (!dev) return deny(401, 'unauthorized')
  touchStatic(st, dev)
  // 和 `/panel/doc` 同一道闸：能开面板的设备才能读这块面板的资源（档位可能在开面板之后才改）
  if (!isAllowed('panelOpen', READ_ONLY)) return deny(403, 'not-allowed')

  const f = resolvePanelDataFile(found.baseDir, parsed.rel)
  if (!f.ok) return deny(f.status, f.status === 413 ? 'too-large' : f.status === 403 ? 'forbidden' : 'not-found')
  // 异地的体积闸和图片同一档：一张超大图在隧道上就是烧服务器流量，局域网不设限（tunnelVerdict 里判 via）
  if (!tunnelVerdict(via, f.size, PHONE_IMAGE_TUNNEL_MAX).ok) return deny(413, 'too-large-for-tunnel')

  // 默认**可变档**（ETag + must-revalidate）：插件随时会改写自己的数据目录，给错 immutable 会让面板看到旧图还刷不掉。
  // 带了 `?v=<记号>` 才给一年的 immutable —— 那是插件在说「这个地址的字节不会变」（地图瓦片那种按坐标取的）
  const immutable = panelDataImmutable(new URL(req.url ?? '/', 'http://x').searchParams.get('v'))
  const etag = fileEtag({ dev: f.dev, ino: f.ino, size: f.size, mtimeNs: BigInt(Math.round(f.mtimeMs)) })
  const headers = cacheHeadersFor({ immutable, etag: immutable ? undefined : etag })
  if (!immutable && notModified(req.headers['if-none-match'], etag)) { res.writeHead(304, headers); res.end(); return }

  if (!panelDataLogged.has(parsed.session)) {
    if (panelDataLogged.size > 64) panelDataLogged.clear()
    panelDataLogged.add(parsed.session)
    audit.record({ at: Date.now(), deviceId: dev.id, deviceName: dev.name, action: 'panelOpen', detail: tm('errCore.phone.auditPanelData', { plugin: found.pluginName, file: parsed.rel.join('/').slice(0, 40) }) })
  }
  try {
    sendBody(res, 200, fs.readFileSync(f.path), f.contentType, headers, req)
  } catch {
    deny(404, 'read-failed')
  }
}

async function handleMedia(req: http.IncomingMessage, res: http.ServerResponse, via: 'lan' | 'tunnel'): Promise<void> {
  const deny = (code: number, error: string): void => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(phoneJson({ error }))
  }
  const st = hooks?.getState()
  const auth = req.headers['authorization']
  const token = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : ''
  const dev = st && token ? findDevice(st, sha256(token)) : null
  if (!dev || !st) return deny(401, 'unauthorized') // 同 /api：不区分原因
  hooks?.setState(touch(st, dev.id, Date.now()))
  if (!isAllowed('media', READ_ONLY)) return deny(403, 'not-allowed')
  await serveMedia(req, res, {
    via,
    resolve: async (projectId, nodeId) =>
      (await queryRenderer('resolve', { projectId, nodeId }).catch(() => null)) as { path: string; video?: boolean } | null,
    openHandle: (h) => openHandle(h, dev.id, assetDeps(dev.id)),
    guard: guardPath,
    refuse: (f) => phoneRefuse(f, refuseCtx()) !== null,
    tunnelMax: PHONE_VIDEO_TUNNEL_MAX,
    pdfMax: PHONE_MAX_PDF,
    pdfTunnelMax: PHONE_PDF_TUNNEL_MAX,
    active: videoActive,
    onStart: (nodeId) => {
      audit.record({ at: Date.now(), deviceId: dev.id, deviceName: dev.name, action: 'media', detail: nodeId ? tm('errCore.phone.auditMedia', { node: nodeId.slice(0, 14) }) : tm('errCore.phone.auditChatFile') })
      hooks?.onClaim() // 复用「推一次状态」——界面上的留痕列表要跟着更新
    }
  })
}

function onRequest(req: http.IncomingMessage, res: http.ServerResponse, via: 'lan' | 'tunnel' = 'lan'): void {
  if (req.method === 'GET' && (req.url ?? '').split('?')[0] === '/asset') {
    void handleAsset(req, res, via).catch(() => { try { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end('{"error":"internal"}') } catch { /* 已断 */ } })
    return
  }
  if (req.method === 'GET' && (req.url ?? '').split('?')[0].startsWith(PHONE_PANEL_DATA_PREFIX)) {
    void handlePanelData(req, res, via).catch(() => { try { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end('{"error":"internal"}') } catch { /* 已断 */ } })
    return
  }
  if ((req.method === 'GET' || req.method === 'HEAD') && (req.url ?? '').split('?')[0] === '/media') {
    void handleMedia(req, res, via).catch(() => { try { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end('{"error":"internal"}') } catch { /* 已断 */ } })
    return
  }
  const chunks: Buffer[] = []
  let size = 0
  req.on('data', (c: Buffer) => {
    size += c.length
    // 请求体上限：这条路上最大的输入就是配对码和几个 id，1MB 绰绰有余。
    // 不设上限的话一个大 POST 就能把内存吃穿。
    if (size > 1024 * 1024) req.destroy()
    else chunks.push(c)
  })
  req.on('end', () => {
    const raw = Buffer.concat(chunks).toString('utf8')
    // 验收实例才有的慢回 / 断线注入（verifyFault.ts：EAS_VERIFY=1 + 未打包 + EAS_VERIFY_PHONE_FAULT），正式包里恒为 null
    const fault = req.method === 'POST' && (req.url ?? '').split('?')[0] === '/api' ? phoneFault(raw, app.isPackaged) : null
    const hold = fault?.replyDelayMs ?? 0
    if (fault?.status) { res.writeHead(fault.status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(phoneJson({ error: 'not-allowed' })); return }
    if (fault?.fail && !fault.delayMs) { req.socket.destroy(); return }
    if (fault?.delayMs) { setTimeout(() => { if (req.socket.destroyed) return; if (fault.fail) req.socket.destroy(); else answer(raw, hold) }, fault.delayMs); return }
    answer(raw, hold)
  })
  /** hold：验收注入的「先处理、回包晚发」毫秒数（正式包恒为 0） */
  function answer(raw: string, hold = 0): void {
    const cancelled = new AbortController()
    res.once('close', () => cancelled.abort())
    const entered = performance.now()
    void handle(req, raw, via, cancelled.signal)
      .then((r) => {
        if (!res.destroyed && req.url === '/api') res.setHeader('Server-Timing', 'phone;dur=' + (performance.now() - entered).toFixed(1))
        return hold > 0 ? new Promise<typeof r>((ok) => setTimeout(() => ok(r), hold)) : r
      })
      .then((r) => {
        if (res.destroyed) return
        if (req.socket.destroyed) return
        // 304 这类不带正文的（2026-11-13）：头照发，body 一个字节不写
        if (r.noBody) {
          res.writeHead(r.code, { 'Cache-Control': 'no-cache', ...(r.headers ?? {}) })
          res.end()
          return
        }
        const html = (r.body as { __html?: string })?.__html
        if (typeof html === 'string') {
          // **别缓存成旧版 JS**（2026-08-30 实测撞到）：用户升级软件之后手机上还跑上一版，
          // 症状是「新功能全都没有」而页面看起来一切正常。
          //
          // 2026-11-13 从 `no-store` 改成 `no-cache` + ETag：目的没变、做法更省。
          // `no-store` 是「连存都不许存」，于是**每次打开都全传一遍** —— 而这个页面已经从当年的
          // 24KB 涨到 263KB（那条「体积也就 24KB，缓存它没有任何收益」的注释随页面一起过期了）。
          // `no-cache` 是「可以存，但每次都要回来问一句」：内容一变（含切界面语言，pageSource 把词典也拼进去了）
          // 哈希就变、手机那份当场失效全量重下；没变就是 304 零 body。旧版 JS 这个风险一点没放大。
          // Pragma/Expires 不再给 —— 它们是 `no-store` 时代给老 WebView 的兜底，和 `no-cache` 的意图相反。
          sendBody(res, r.code, Buffer.from(html, 'utf8'), 'text/html; charset=utf-8', {
            'Cache-Control': 'no-cache',
            ...(extraResHeaders.get(req) ?? {}),
            // 面板文档那条路由自带一套头（插件面板的 CSP 等，与电脑逐字相同）——放在最后，它说了算
            ...(r.headers ?? {})
          }, req)
          return
        }
        // 接口返回同样不许缓存 —— 会话列表、对话内容都是随时在变的东西
        // 整份回包过 phoneJson：任何一个落单的代理项（半个表情）都会让 iOS 的 JSONDecoder 把整份判坏（裁定 R39）。
        // 局域网明文口、局域网 HTTPS 口、隧道口三个口共用这一份 onRequest，所以这里一处就都盖到了
        sendBody(res, r.code, Buffer.from(phoneJson(r.body), 'utf8'), 'application/json; charset=utf-8', { 'Cache-Control': 'no-store', ...(extraResHeaders.get(req) ?? {}), ...(r.headers ?? {}) }, req)
      })
      .catch(() => {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(phoneJson({ error: 'internal' }))
      })
  }
}

/** 起服务：隧道专用口（只听 127.0.0.1），再加上——当前有能监听的地址的话——局域网那两个口。**绝不绑 0.0.0.0**，见文件头。
 *  没有能监听的地址（没连网、或网络给的是公网地址）**不算失败**：服务照样起来，在外面的手机照样经隧道连得进来，
 *  局域网口等有地址、有人要用时再开（index.ts 的 followLan）。原来这种情况整个服务都不起，要等重启。 */
export function start(h: Hooks): { ok: boolean; error?: string } {
  if (started) return { ok: true }
  hooks = h
  started = true

  // ── 隧道专用口：只听 127.0.0.1，外面直连不到；隧道客户端从本机接进来 ──
  // 它和电脑在哪个网络无关，**不跟着局域网口开关**（隧道客户端启动时就记死了这个端口，换了它在外面的手机全断）。
  // 起不来不算整体失败：局域网那条照常
  try {
    const id = h.getIdentity()
    tunnelTls = hardenServer(https.createServer({ ...serverOptions(TUNNEL_LIMITS), key: id.identity.key, cert: id.identity.cert, handshakeTimeout: TLS_HANDSHAKE_TIMEOUT_MS }, (q, r) => onRequest(q, r, 'tunnel')), TUNNEL_LIMITS)
    const t = tunnelTls
    t.listen(0, '127.0.0.1', () => {
      if (tunnelTls !== t) return // 这期间服务被关掉了
      const a = t.address()
      tunnelPort = a && typeof a === 'object' ? a.port : 0
      console.log(`[phone] tunnel-only https on 127.0.0.1:${tunnelPort}`)
      hooks?.onPorts?.()
    })
    t.on('error', (e) => console.error('[phone] 隧道专用口出错，在外面将连不上', e))
  } catch (e) {
    tunnelTls = null
    tunnelPort = 0
    console.error('[phone] 起隧道专用口失败，在外面将连不上', e)
  }

  const host = lanAddress()
  if (host) openLan(host)
  return { ok: true }
}

/**
 * 在 `host` 上打开局域网那两个口（给浏览器的明文口、给 App 的 TLS 口）。只在服务开着、这两个口关着时才开。
 * `host` **必须出自 listenList()**（筛过的候选里的私有地址）——不接受任意地址，那等于允许绑 0.0.0.0 或公网地址。
 * listen 是异步的，结果**一定回调一次**：`open` = 明文口真的在听了；`failed` = 没开成（多半是换网络那一刻新地址还没就绪），
 * 已经收拾回「关着」的状态，调用方过一会儿再来；`cancelled` = 没去开（服务没起、已经开着）或者还没出结果就被关掉了，不算失败。
 * TLS 口单独失败不算没开成（界面上 securePort = 0 看得见）。
 */
export function openLan(host: string, done?: (r: OpenResult) => void): void {
  if (!started || !hooks || plain) { done?.('cancelled'); return }
  if (!listenList().some((c) => c.address === host)) { done?.('failed'); return }
  const h = hooks
  const gen = ++lanGen
  const stale = (): boolean => gen !== lanGen
  // 这一次打开只出一个结果；两个口都有了结果（或明文口没开成）才放走等着的人（lanSettled）。
  // 等着的人记在**这一次自己的**名单上：上一次留下的迟到回调只能放走它自己那一批，放不走这一次的
  let settled = false
  let tlsDone = false
  const waiters: Array<() => void> = []
  openWaiters = waiters
  const flush = (): void => { if (settled && tlsDone) for (const w of waiters.splice(0)) w() }
  const settle = (r: OpenResult): void => {
    if (settled) return
    settled = true
    if (openSettle === settle) openSettle = null
    if (r !== 'open') tlsDone = true // 明文口没开成 / 被取消：TLS 口不等了
    done?.(r)
    flush()
  }
  const tlsSettled = (): void => { tlsDone = true; flush() }
  openSettle = settle

  // 三个口都套统一限额（serverLimits.ts）：Node 默认的请求超时太松、连接数不限
  plain = hardenServer(http.createServer(serverOptions(LAN_LIMITS), onRequest), LAN_LIMITS)
  const p = plain
  // 运行期出错（比如接受连接时描述符耗尽）要有人接：net.Server 的 'error' 没人监听就是主进程未捕获异常。
  // 还没绑上时的错误是「没开成」，listen.ts 已经记过并回调了，这里不重复记
  p.on('error', (e) => { if (p.listening) console.error('[phone] 明文口出错，浏览器将连不上', e) })
  // 端口 0 = 让系统挑一个空闲的。固定端口没有好处：手机是扫码拿地址的，
  // 不需要人记住端口；固定反而更容易被同网段扫到。
  // 先试上次的端口（listen.ts）：app 记住的局域网地址重启后、换回这个网络后还能用
  const plainFailed = (e: NodeJS.ErrnoException): void => {
    if (stale()) { settle('cancelled'); return }
    // 一次没开成只记这一行（两个口各自的错误明细 listen.ts 已经记了）；验收脚本按它数「试了几次」
    console.log(`[phone] 局域网口没开成：${host}（${e.code ?? e.message}）`)
    openSettle = null // 这一次的结果是「没开成」，由下面那句报；别让 closeLan 先把它按「被取消」结掉
    closeLan() // 明文口没开成：TLS 口也一起收掉，整个回到「关着」，别留半开
    hooks?.onPorts?.()
    settle('failed')
  }
  try {
    listenPreferred(p, host, h.getState().ports?.plain, (port) => {
      if (stale()) { p.close(); settle('cancelled'); return } // 等它绑上的这一会儿已经被关掉 / 重开了：这一个不要了
      boundHost = host
      boundPort = port
      rememberPorts()
      console.log(`[phone] http  listening on ${boundHost}:${boundPort}`)
      hooks?.onPorts?.()
      settle('open')
    }, plainFailed)
  } catch (e) {
    // listen 当场抛了（不该发生）：同样收拾回「关着」。不接住的话 plain 留在「正在开」，之后再也不会去开
    plainFailed(e as NodeJS.ErrnoException)
  }
  // 明文口当场就没开成（上面已经收拾干净了）：TLS 口不用建了，建了也是个没人管的监听
  if (stale()) return

  // ── TLS 那个口 ────────────────────────────────────────────────
  // **起不来不算整体失败。** 明文那条是今天就在用的路径（浏览器扫码），
  // 不能因为新功能出问题就把它一起拖下水。起不来就是「app 连不上，
  // 浏览器照常」，而这件事在界面上看得见（securePort = 0）。
  try {
    const id = h.getIdentity()
    secure = hardenServer(https.createServer({ ...serverOptions(LAN_LIMITS), key: id.identity.key, cert: id.identity.cert, handshakeTimeout: TLS_HANDSHAKE_TIMEOUT_MS }, onRequest), LAN_LIMITS)
    const s = secure
    s.on('error', (e) => {
      if (s.listening) console.error('[phone] TLS 口出错，app 将连不上（浏览器不受影响）', e)
    })
    listenPreferred(s, host, h.getState().ports?.secure, (port) => {
      if (stale()) { s.close(); tlsSettled(); return }
      securePort = port
      rememberPorts()
      console.log(`[phone] https listening on ${host}:${securePort}`)
      hooks?.onPorts?.()
      tlsSettled()
    }, () => {
      if (stale() || secure !== s) { tlsSettled(); return }
      s.close()
      secure = null
      securePort = 0
      hooks?.onPorts?.()
      tlsSettled()
    })
  } catch (e) {
    secure = null
    securePort = 0
    console.error('[phone] 起 TLS 口失败，app 将连不上（浏览器不受影响）', e)
    tlsSettled()
  }
}

/** 正在开的那一次两个口都有了结果（或超过 `ms`）就返回；没有在开立刻返回。
 *  给 endpoints 用：手机经隧道来的这条请求可能刚让电脑去开局域网口，监听通常几毫秒就好——等它一下，新地址就能直接带回去。 */
function lanSettled(ms: number): Promise<void> {
  if (!isLanOpening()) return Promise.resolve()
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms)
    openWaiters.push(() => { clearTimeout(t); resolve() })
  })
}

/** 关掉局域网那两个口。**只关这两个**：隧道专用口、正在进行的配对、限流计数都不动（那是 stop 的事）。
 *  挂着的连接一起断掉——地址已经不是这台电脑的了，留着它们只会占着名额等超时。 */
export function closeLan(): void {
  lanGen++ // 还在路上的 listen 回调回来时对不上号，自己把自己收掉
  const waiting = openSettle
  openSettle = null
  for (const s of [plain, secure]) {
    if (!s) continue
    s.close()
    s.closeAllConnections()
  }
  plain = null
  secure = null
  boundHost = ''
  boundPort = 0
  securePort = 0
  // 正在开的那一次到此为止：按「被取消」出结果（被关掉的口不一定还有回调回来，不结掉的话等结果的人会一直等）
  waiting?.('cancelled')
}

/** 两个口都起来之后记下端口，下次启动先试它们。没变就不写（setState 会落盘并推界面） */
function rememberPorts(): void {
  if (!hooks || !boundPort || !securePort) return
  const st = hooks.getState()
  if (st.ports?.plain === boundPort && st.ports?.secure === securePort) return
  hooks.setState({ ...st, ports: { plain: boundPort, secure: securePort } })
}

/** 关服务：三个口全关，进行中的配对和限流计数清掉。**同步关掉，不等退出** —— 用户点了开关就该立刻看不到那个端口。
 *  `started = false` 之后 openLan 一律不开——总开关关着时，后台的跟随逻辑不能把口重新打开（index.ts 文件头第 1 道锁）。 */
export function stop(): void {
  phoneChatWake.clear()
  started = false
  closeLan()
  tunnelTls?.close()
  tunnelTls = null
  tunnelPort = 0
  remoteHits = []
  issuedToken = null
  claims.clear()
  pending.clear()
}

app.on('will-quit', stop)
