// 手机端的配对与设备表。**纯逻辑，不碰 fs / net / electron** ——
// 这一层决定「谁能进来」，是整条链路上最不能出错也最该被单测的地方。
// 落盘和网络在别处，各管各的。
//
// 设计取舍写在这里，别散在调用处：
//
// ① **配对码一次性、60 秒过期。** 不做成长期有效的「连接密码」——那种东西
//    会被截图、会被抄进笔记、会在换手机时被复用。一次性意味着泄漏的窗口
//    只有那 60 秒，而且用掉即失效。
//
// ②（连接码配对例外见 pinPair.ts / pakeRoutes.ts：设了六位连接码时，手机证明知道码即可，由 addDevice 直接记账）
// ② **扫到码不等于配上。** claim() 只把请求变成「待确认」，
//    真正生效要人在电脑上点 approve()。二维码被隔着肩膀拍到也没用 ——
//    他还得能碰到你的电脑。
//
// ③ **每台设备一条独立凭证**，可单独吊销。手机丢了点一下就断，
//    不影响别的设备，也不用换整套密钥。
//
// ④ **只存 token 的哈希。** 明文 token 在签发那一刻返回一次，之后系统里
//    不存在 —— 设备表被读走也拿不到能用的凭证。

/** 配对码活多久。短到泄漏窗口可忽略，长到够走完「打开手机 → 扫码」。 */
export const PAIR_TTL_MS = 60_000

export interface PendingPair {
  /** 配对码本身（显示在二维码里） */
  code: string
  createdAt: number
  /** 扫码方自报的名字，如 "iPhone 15"。**不可信**，只用于电脑上那句提示 */
  deviceName?: string
  /** 已经被扫、正在等电脑上点确认 */
  claimed: boolean
  /** 这张码输错了几次。到 MAX_BAD_TRIES 作废（2026-10-03 补：原来没有次数限制） */
  badTries?: number
  /** 「在外面绑定」（A3）的请求：没有配对码，靠同账号凭票进来；电脑上要核对的 6 位安全码 */
  remote?: { sas: string }
  /** 这一单活多久。不填 = PAIR_TTL_MS；在外面绑定要人走到电脑前核对安全码，给 2 分钟 */
  ttlMs?: number
  /** 这一单的身份（每次被提交都换新）。电脑上点「允许 / 拒绝」时必须带上它看到的那一单的身份：
   *  弹窗显示的是 A，点下去的瞬间 B 把这一单覆盖了，不带身份的话你批准的就是 B（2026-10-05 审查建议项 3） */
  reqId?: string
}

export interface Device {
  id: string
  name: string
  /** token 的哈希。**明文只在签发那一刻返回一次，之后系统里不存在** */
  tokenHash: string
  pairedAt: number
  lastSeenAt: number
}

/** 隧道（在外面用）的设置。**跟总开关分开** ——
 *  「在家能用」和「在外面能用」是两件事，风险也不一样：
 *  局域网那条最坏是同一个 Wi-Fi 下的人；隧道那条把你的电脑挂到了公网可达的位置
 *（虽然进门仍要指纹 + token）。所以它有自己的开关，而且**默认关**。 */
export interface TunnelPrefs {
  enabled: boolean
  /** 自定义隧道服务器。空 = 用内置的那个。
   *  留这个口子是给不愿意用公共隧道、自己架一台的人 —— 不是默认路径 */
  host?: string
  port?: number
}

export interface PhoneState {
  /** 功能总开关。关着时服务器根本不监听 */
  enabled: boolean
  /** 允许同账号的手机在外面申请绑定（A3）。**默认开**（定稿 D1）：每一单仍要电脑前的人核对安全码并点允许 */
  remotePair?: boolean
  devices: Device[]
  /** 当前展示的配对码；null = 没在配对 */
  pending: PendingPair | null
  tunnel: TunnelPrefs
  /** 上次监听的端口。重启时先试它们（listen.ts），app 记住的局域网地址才不会每次重启就失效 */
  ports?: { plain: number; secure: number }
}

export const emptyState = (): PhoneState => ({
  enabled: false,
  devices: [],
  pending: null,
  tunnel: { enabled: false }
})

/** 隧道开关。**总开关关着时它没有意义** —— 服务器都没起，没有东西可以被隧道过去 */
export function setTunnel(s: PhoneState, t: TunnelPrefs): PhoneState {
  return { ...s, tunnel: t }
}

/** 一张码最多输错几次。到了就作废 —— 6 位码 + 60 秒本来已经很难猜，这是兜底，
 *  也让「有人在对着你的电脑试码」这件事有个看得见的结果（码没了、留痕里有记录） */
export const MAX_BAD_TRIES = 5

/** 配对码过期了吗 */
export function pairExpired(p: PendingPair, now: number): boolean {
  return now - p.createdAt >= (p.ttlMs ?? PAIR_TTL_MS)
}

/** 这一单"手机已提交、等电脑上点允许"，并且还没过时限。
 *  过了时限没人点就不再算 —— 否则界面一直以为有人在等：全局弹窗到点自己隐藏了，
 *  设置里的配对区却因为"有人在等"整块不渲染，「生成配对码」也没了，只能重启。
 *  没被手机提交的码过期不归这里管：界面自己有"码已过期，刷新"。 */
export function claimLive(p: PendingPair | null, now: number): p is PendingPair {
  return !!p && !!p.claimed && !pairExpired(p, now)
}

/**
 * 手机扫了码，来认领。**只把它变成「待确认」，不发凭证。**
 *
 * 三种拒绝理由必须分开返回 —— 手机上要显示不同的话：
 * · no-pending  电脑上压根没在配对（用户可能还没打开那个开关）
 * · bad-code    码不对（扫了张旧的、或者别人的）
 * · expired     超过 60 秒了，让电脑上刷新一张
 */
export function claim(
  s: PhoneState,
  code: string,
  deviceName: string | undefined,
  now: number,
  reqId?: string
): { ok: true; state: PhoneState } | { ok: false; reason: 'no-pending' | 'bad-code' | 'expired' | 'locked'; state?: PhoneState } {
  const p = s.pending
  // 在外面绑定的那一单没有配对码，不能被输码认领
  if (!p || p.remote) return { ok: false, reason: 'no-pending' }
  // **先判码对不对，再判过期。** 反过来的话，拿一张刚生成的码扫错了对象
  // 会被告知「过期」，用户只会一直重刷那张根本没问题的码。
  if (p.code !== code) {
    const tries = (p.badTries ?? 0) + 1
    // 输错到上限：这张码作废（调用方要把 state 写回去）
    if (tries >= MAX_BAD_TRIES) return { ok: false, reason: 'locked', state: { ...s, pending: null } }
    return { ok: false, reason: 'bad-code', state: { ...s, pending: { ...p, badTries: tries } } }
  }
  if (pairExpired(p, now)) return { ok: false, reason: 'expired' }
  return { ok: true, state: { ...s, pending: { ...p, claimed: true, deviceName, reqId } } }
}

/**
 * 在外面绑定（A3）：凭票通过之后登记这一单。
 *
 * **必须在拿到票的校验结果之后、同一个同步片段里读最新状态再写** —— 校验账号服务是异步的，
 * 两张票同时进来时，都在"校验前"看过占线，等各自校验回来再写就会后一个覆盖前一个。
 * 所以占线在这里重新判（读的是调用方此刻传进来的最新状态），占线就让后来的走 busy，不覆盖。
 */
export function claimRemote(
  s: PhoneState,
  r: { reqId: string; deviceName: string; sas: string; ttlMs: number },
  now: number
): { ok: true; state: PhoneState } | { ok: false; reason: 'busy' } {
  if (claimLive(s.pending, now)) return { ok: false, reason: 'busy' }
  return {
    ok: true,
    state: { ...s, pending: { code: '', createdAt: now, claimed: true, deviceName: r.deviceName, remote: { sas: r.sas }, ttlMs: r.ttlMs, reqId: r.reqId } }
  }
}

/** 电脑上点的是不是此刻在等的那一单。身份缺失、或这一单已经被别人换掉了，都算不是 */
export function sameRequest(p: PendingPair | null, reqId: unknown): boolean {
  return !!p && p.reqId === (typeof reqId === 'string' ? reqId : undefined)
}

/** 手机自报的名字**不可信**：去掉控制字符 + 截断，免得它把电脑上那行提示写花，
 *  或者塞个换行伪造出第二行文案。 */
function safeName(raw: string | undefined): string {
  const s = (raw ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24)
  return s || '手机'
}

/**
 * 人在电脑上点了「允许」。这一刻才真正产生一台设备。
 *
 * 调用方负责生成 id / token / tokenHash（那要用 crypto，本模块保持纯）。
 * 这里只管状态迁移，以及**必须已经被 claim 过**这条前置 ——
 * 没人扫码时电脑上不该出现「允许」按钮，真出现了也不能放行。
 */
export function approve(
  s: PhoneState,
  device: { id: string; tokenHash: string },
  now: number,
  reqId?: string
): { ok: true; state: PhoneState; device: Device } | { ok: false; reason: 'no-claim' | 'expired' | 'changed' } {
  const p = s.pending
  if (!p || !p.claimed) return { ok: false, reason: 'no-claim' }
  if (pairExpired(p, now)) return { ok: false, reason: 'expired' }
  // **批准的必须是你看到的那一单。** 这一单在你点之前被另一张票 / 另一次扫码换掉了 → 不放行，界面重新显示新的那一单
  if (p.reqId !== reqId) return { ok: false, reason: 'changed' }
  const d: Device = {
    id: device.id,
    name: safeName(p.deviceName),
    tokenHash: device.tokenHash,
    pairedAt: now,
    lastSeenAt: now
  }
  return { ok: true, state: { ...s, pending: null, devices: [...s.devices, d] }, device: d }
}

/** 电脑上点「拒绝」，或者配对码作废 */
/** 连接码配对通过（SPAKE2+）之后直接加一台设备：不经「待确认 → 人点允许」。
 *  通过的条件在 pinPair.ts（手机证明了它知道码），这里只管记账。不动 pending（可能正有别的局域网配对在等人点） */
export function addDevice(
  s: PhoneState,
  device: { id: string; tokenHash: string; name?: string },
  now: number
): { state: PhoneState; device: Device } {
  const d: Device = { id: device.id, name: safeName(device.name), tokenHash: device.tokenHash, pairedAt: now, lastSeenAt: now }
  return { state: { ...s, devices: [...s.devices, d] }, device: d }
}

export function cancelPair(s: PhoneState): PhoneState {
  return { ...s, pending: null }
}

/** 踢掉一台设备。手机丢了就点这个。 */
export function revoke(s: PhoneState, deviceId: string): PhoneState {
  return { ...s, devices: s.devices.filter((d) => d.id !== deviceId) }
}

/** 认一台设备。**比对哈希，不比对明文** —— 明文 token 系统里根本没存。 */
export function findDevice(s: PhoneState, tokenHash: string): Device | null {
  return s.devices.find((d) => d.tokenHash === tokenHash) ?? null
}

/** 记一次访问时间。设备表上「最后一次访问」那一列靠它。 */
export function touch(s: PhoneState, deviceId: string, now: number): PhoneState {
  return {
    ...s,
    devices: s.devices.map((d) => (d.id === deviceId ? { ...d, lastSeenAt: now } : d))
  }
}

/** 关掉总开关。**顺带清掉待确认的配对** —— 关了又开时不该还留着一张旧码。
 *  已配对的设备**不清**：关开关是「先别用」，不是「重新来过」。 */
export function setEnabled(s: PhoneState, enabled: boolean): PhoneState {
  return { ...s, enabled, pending: enabled ? s.pending : null }
}

/** 白名单：手机能请求的动作。不在这张表上的一律拒，不进任何业务逻辑。 */
export const ACTIONS = [
  'projects',
  'status',
  'sessions',
  'files',
  'file',
  /** 文本文件分页读（offset / limit，2026-10-17）。**是读操作** —— 只读档也给，跟 `file` 同一级。
   *  老电脑没有这个动作会回 403，新 App 退回只看 `file` 的第一页（截断版） */
  'fileChunk',
  /** 视频流式读（GET /media，HTTP Range，2026-10-17）。**是读操作** —— 只读档也给。
   *  它不是 POST /api 的动作（要流式、要 Range），但同样要过这张表（isAllowed）和留痕，所以也登记在这里 */
  'media',
  /** 图片等静态资源（GET /asset，带 ETag / immutable 两档缓存，2026-11-13）。**是读操作** —— 只读档也给，
   *  和 `file` / `media` 同一级：它取的就是 `file` 原来 base64 塞回包的那些字节，只是换成可缓存的 HTTP 回包。
   *  同样不是 POST /api 的动作，但同样要过这张表与留痕 */
  'asset',
  'newSession',
  /** 新建 Bot（2026-12-23）：项目里没有就建一个、有就用现有的，开一段新对话并发出第一句。**写操作**，只读档不给。老电脑回 403，手机就不出这一格 */
  'newBot',
  'send',
  /** 回应会话正在等的那张征询卡（2026-10-21）。**是写操作**（等于替你发一条回应消息）——进 WRITE_ACTIONS，只读档不给。
   *  老电脑没有这个动作会回 403，新 App / 网页据此把卡显示成「到电脑上处理」 */
  'answerCard',
  /** 手机审批（G3，2026-11-02）：对这段对话正在等的工具审批回「允许一次 / 拒绝」。**是写操作**（等于替你点了允许）——进 WRITE_ACTIONS，只读档不给。
   *  没有「全部允许」也没有「本对话允许」（首启 B 期收掉，scope:'chat' 回 chat-allow-gone），手机批准永远只算这一次（session.ts 的 approveExternal / phoneApproval.ts）。老电脑没有这个动作回 403，手机退回「到电脑上批」 */
  'approve',
  /** 电脑和手机共用的消息队列（P1b，2026-10-23；判断全在 session.ts，取参与码映射在 queueAction.ts）：调整方向 / 取消一条 / 继续 / 仍然发送 / 停止。
   *  **都是写操作**（改电脑上的队列、打断正在跑的一轮）——进 WRITE_ACTIONS，只读档不给。团队成员 / 定时任务的会话回 403 read-only（D5）。
   *  stop 是「暂停队列 + 打断这一轮」，不是结束整段会话。老电脑没有这几个动作回 403，新 App / 网页据此不出队列按钮（还要看 chat 回包有没有 qcap） */
  'queueSteer',
  'queueCancel',
  'queueResume',
  'queueForce',
  'stop',
  /** 读一个会话最近的对话。**是读操作** —— 只读档里也给，
   *  不然「只读」就成了「只能看状态、看不到内容」，跟看文件那条不一致 */
  'transcript',
  /** 对话与电脑同源（2026-10-22）：每一轮的工具调用摘要、插件执行、卡片、压缩 / 失败，按轮次版本号只发变了的。**读操作**，只读档也给。
   *  老电脑没有这个动作回 403，新 App / 网页退回 `transcript` */
  'chat',
  'chatWait', // bounded read-only invalidation; no contents or queue acknowledgements
  /** 点开一行工具调用时取详情（参数、输出尾巴、改动红绿行；各 ≤ 8192 字）。**读操作** */
  'execDetail',
  /** 上传附件（2026-10-27）：照片 / 文件分块传进电脑暂存区；叉掉没发的附件。**都是写操作**——进 WRITE_ACTIONS，只读档不给 */
  'uploadChunk',
  'uploadDrop',
  /** 这段对话的资产（2026-12-23，同电脑右侧「资产」）：列表 + 每条一个只认这台设备的短时句柄，打开走 `/asset?h=`、`/media?h=`、`file` / `fileChunk` 的 `h`。**读操作** */
  'chatAssets',
  /** 对话里的其他几页（2026-12-23，同电脑右侧）：改过的代码与逐轮红绿行、执行清单、协作成员、插件、快捷终端的输出。**都是读操作** */
  'chatCode',
  'chatCodeDiff',
  'chatPlan',
  'chatCrew',
  'chatPlugins',
  'chatTerm',
  /** 对话里 AI 返回的图（2026-10-26）：按哈希名取缩略图 / 大图。**读操作**，只读档也给。只认这段对话引用过的那几张（chatAction.ts 的 findChatImage） */
  'chatImage',
  /** app 配对之后来问「以后怎么找到你」：隧道门牌号 + 全部局域网候选。
   *
   *  **故意不放进二维码。** 二维码是唯一的带外通道（从屏幕直接进摄像头，
   *  中间人碰不到），位置很贵，只该留给真正需要这个性质的东西 ——
   *  也就是指纹。门牌号和地址不是秘密，从**已认证的 TLS 连接**上取，
   *  安全性一样，还省下了带外通道的空间（编码器只到 121 字节）。 */
  'endpoints',
  /** 空间列表（id / 名字 / 颜色 + 电脑当前所在空间）。**是读操作** —— 手机据此按空间分组，只读档也给。
   *  老电脑没有这个动作，会回 403，新 App 把它当成「只有一个默认空间」（2026-10-05） */
  'spaces',
  /** 首页对话树（2026-12-23）：派出去的成员、Bot 对话、每段对话是哪家 AI。**读操作**。老电脑回 403，手机就不画这几样 */
  'handoffs',
  /** 推送登记（2026-10-21，App 关着也收提醒）：手机交出推送令牌、拿回这台手机专用的钥匙。
   *  **是写操作**（让电脑往外推东西）——进 WRITE_ACTIONS，只读档不给；只走 TLS 口（明文口回 403 tls-only）。
   *  老电脑没有这个动作回 403，新 App 当作「这台电脑不支持」 */
  'pushRegister',
  /** 推送注销：删掉自己的登记。只读档也给（删自己的登记总是安全的） */
  'pushUnregister',
  /** 手机点进对话 = 看过了（2026-10-27）：清掉这段对话的「完成待看」提醒，同电脑上点开对话（渲染层 features/phone/seen.ts，只清 done，
   *  待审批 / 等你答卡的不清）。只灭一个提醒、不碰对话内容与队列——**不算写操作**，只读档也给（看过就是看过），不记留痕（同 chat）。
   *  老电脑没有这个动作回 403，手机不提示、照旧用 */
  'seen',
  /** 模型键（2026-10-28，spec 2026-10-28-phone-model-key-design.md）：点开菜单时取模型 / 强度清单（`chatParams`，已启动用 sessionId、没启动用 projectId+nodeId）、
   *  取供应商 Logo（`brands`，每个 id 只取一次，手机缓存）。**读操作**，只读档也给，不记留痕。老电脑没有这几个动作回 403，手机退回相机键 */
  'chatParams',
  'brands',
  /** 额度（2026-10-29，spec 2026-10-29-phone-quota-design.md）：三家 AI 的额度快照（5 小时 / 每周 / TAVO harness 按服务商），**读操作**，
   *  只读档也给、不记留痕。回包由 shared/phoneQuota.ts 精简，hot 在电脑算好。老电脑没有这个动作回 403，手机整块额度不出现 */
  'quota',
  /** 手机改这段对话的模型 / 强度。**是写操作**（改电脑上会话的下一条消息用什么模型）——进 WRITE_ACTIONS，只读档不给。
   *  闸门（团队 / 定时对话只读、这一轮在跑不让改、只认清单里的值）在 session.ts 的 phoneSetParamsExternal */
  'setParams',
  'todos',
  'todoToggle',
  'todoAdd',
  'renameChat',
  /** 「新建」里能选哪几家 agent（2026-12-23）：**是读操作**，只给 id / 名字 / 品牌。选中的那家随 newSession 的 cli 带回来，电脑按同一份清单再认一遍。老电脑回 403，手机不出这一行 */
  'agents',
  /** 知识库只读（2026-11-03）：列库 / 逐层浏览 / 读一篇笔记 / 按文件名与索引摘要搜——**全是读操作**，只读档也给，不进 WRITE_ACTIONS。
   *  只认库 id；越界、隐藏目录、软链出库、非 .md、凭证内容一律拒（src/main/phone/wikiRead.ts）。读一篇笔记（`wikiRead`）留痕，其余不记。老电脑回 403，手机藏起入口 */
  'wikiBases',
  'wikiOpen',
  'wikiRead',
  'wikiSearch',
  'asstChats',
  'asstMentionables',
  'asstFile',
  'asstSendCards',
  'asstStart',
  'asstSendDecide',
  /** 助理记忆页（2026-11-03，P-B）：读 `asstMemory`（三段列表 / 一条详情；敏感条目在电脑上就拿掉标题与正文）、`asstUnlock`（手机 Face ID 通过后申请 5 分钟许可，
   *  许可只在电脑内存里按设备记；**软闸**，挡的是手机被借用时一眼看光）——只读档也给；写 `asstMemDecide`（保留 / 丢掉待审候选）、`asstForget`（彻底忘记，要 confirm:true）——进 WRITE_ACTIONS。
   *  手机不做编辑和手填新增。边界与理由见 phone/asstMemory.ts 文件头 */
  'asstMemory',
  'asstUnlock',
  'asstMemDecide',
  'asstForget',
  /** 助理提醒卡（P-C）：读 `asstReminders`（按任务 id 取名字 / 状态 / 时间，不含提示词）；写 `asstReminderAct`（启用 / 暂停 / 不要 / 改时间；只管助理建的，没有「立即运行」）。边界见 phone/asstRemind.ts */
  'asstReminders',
  'asstReminderAct',
  /** 助理的定时任务汇报（P-D）：读 `asstReports`（列表 / 一条详情，不含绝对路径）；写 `asstReportsSeen`（标已读）。汇报不进项目状态机。边界见 phone/asstReports.ts */
  'asstReports',
  'asstReportsSeen',
  /** 手机上的插件面板（2026-11-11，P1；设计 docs/reports/2026-11-11-plugin-panel-mobile-design.html）：
   *  `panelList` 列出声明了 `panels[].mobile` 的面板、`panelOpen` 开一块（回会话号 + 取面板文档的一次性票）、
   *  `panelRpc` 把面板的 JSON-RPC 转给电脑上现成的宿主、`panelPoll` 取攒着的宿主通知（兼心跳）、`panelClose` 关掉。
   *
   *  **五个全是写操作**（E3＝只读档完全不开面板）：面板里一个按钮就能调插件工具、写插件数据目录，
   *  连「列一下有哪些面板」也不给 —— 只读档的意思是「这台手机只能看」，给了列表就等于给了入口。
   *  老电脑没有这几个动作会回 403，手机页据此藏起插件入口。 */
  'panelList',
  'panelOpen',
  'panelRpc',
  'panelPoll',
  'panelClose',
  /** 面板把一句话交给**用户在手机上选的**那条 AI 对话（2026-11-12，P2；电脑上那条是面板的 `panel/chat.send`）。
   *  **是写操作**（等于替你往对话里发了一条）—— 进 WRITE_ACTIONS、只读档不给、每次留痕。
   *  闸门：插件要声明 `permissions.chatSend`、只给本地插件、对话必须在这块面板所属的项目里、限频、限长、文本清洗（同电脑）。 */
  'panelChatSend',
  /** 面板在**这个项目**里新开一条接好本插件的 AI 对话（2026-11-12，P3；电脑上那条是面板的 `panel/chat.open`）。
   *  **是写操作**（在你画布上多一个节点）—— 进 WRITE_ACTIONS、只读档不给、每次留痕。只往已有的顶层 Frame 里加，不新建 Frame / 项目、不启动进程。 */
  'panelChatOpen',
  /** 面板里那个会花钱的按钮：在手机上输**电脑上设的操作口令**换一段授权（2026-11-12，P4）。
   *  **是写操作**——进 WRITE_ACTIONS、只读档不给、每次留痕（只记授权成没成与分钟数，**绝不记口令**）。
   *  口令校验在电脑（spendAuth.verify，与确认卡共用错误计数与锁定）；开出来的授权只属于这块面板 + 这台设备 + 这几分钟，
   *  **不开 AI 那个全局授权窗口**。 */
  'panelPayAuth'
] as const
export type PhoneAction = (typeof ACTIONS)[number]

/** 写操作 —— 这几个会**改变电脑上的状态**，每一次都要留痕（见 audit.ts）。
 *
 *  **不再要求逐次人工确认**（2026-08-29 拆掉）：那道闸假设你能碰到电脑，
 *  而这个功能就是为够不着电脑时用的 —— 详见 server.ts 里 newSession 那段。 */
export const WRITE_ACTIONS: readonly string[] = ['newSession', 'newBot', 'send', 'answerCard', 'approve', 'pushRegister', 'queueSteer', 'queueCancel', 'queueResume', 'queueForce', 'stop', 'uploadChunk', 'uploadDrop', 'setParams', 'todoToggle', 'todoAdd', 'renameChat', 'asstStart', 'asstSendDecide', 'asstMemDecide', 'asstForget', 'asstReminderAct', 'asstReportsSeen', 'panelList', 'panelOpen', 'panelRpc', 'panelPoll', 'panelClose', 'panelChatSend', 'panelChatOpen', 'panelPayAuth']

/** 这个动作现在放不放行。**在电脑端判，不在手机端判** —— 手机是不可信客户端，
 *  它界面上没有的功能，协议层面也必须没有。
 *
 *  readOnly = 只读档：所有写操作一律拒，即使协议上认得这个名字 ——
 *  藏起手机上的按钮不算白名单。 */
export function isAllowed(action: string, readOnly: boolean): action is PhoneAction {
  if (!(ACTIONS as readonly string[]).includes(action)) return false
  return readOnly ? !WRITE_ACTIONS.includes(action) : true
}
