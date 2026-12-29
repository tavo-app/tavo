// 每一轮「从哪发的」（首启 B 期任务 1，2026-11-27）。纯函数，无状态；状态在 session.ts 的 live.turnOrigin。
// 用途：审批工具（permission_prompt）只问电脑前用户亲手发的那一轮，其余来源 —— 含不知道来源的（undefined）—— 一律拒。
// 漏标一条来源就是安全漏洞（不该问的轮次被问了），所以判据是白名单：只有 desk 放行，别的都不放。
//
// 写入点（session.ts，只在真正写出去之后）：deliverMessage / restartAndDeliverNow 的 writeStdin 成功（含显式发送交接成功）、
// 两处 acp.deliver 的 onSent 回调。清空点：turn.done（含打断；被 absorbSelfInitiatedDone 吞掉的空一轮不算）、致命错误、会话结束。
// background.wake 自起的一轮不经写出点 → 上一轮 turn.done 已清空 → undefined → 拒。
// 已知、偏安全（任务 1 复核 P1）：切模型等 slash 回执晚于静默期（slashSilence.ts 的 SILENCE_TIMEOUT_MS，8 秒）才到时，用户紧接着发的那一轮已经记成 desk，
// 这条迟到回执的 turn.done 会把它清掉 → 这一轮里的审批按「不是电脑前发的」多拒一次。没修：清得多只会多拒，不会多问。
// 同理（终审 Minor 7）：Claude 若把忙时写入的消息当成单独的新一轮，上一轮的 turn.done 会清掉刚记上的 desk → 多拒一次（安全方向）。

export type TurnOrigin = 'desk' | 'phone' | 'assistant' | 'auto' | 'team' | 'schedule' | 'host'

/** 同一轮里又写入一条时取更严的：只要有一条不是 desk，这一轮就不是 desk；
 *  cur 为 undefined（这一轮还没写过）→ 取 next；cur 已经不是 desk → 留着 cur（先到的那个非 desk 值）；cur 是 desk → 取 next */
export function mergeOrigin(cur: TurnOrigin | undefined, next: TurnOrigin): TurnOrigin {
  return cur === undefined ? next : (cur !== 'desk' ? cur : next)
}

/** 只有 desk 且会话无 owner、且不是 merger 角色才许问；undefined 一律不许 */
export function promptMayAsk(o: { origin: TurnOrigin | undefined; owner: string | undefined; role: string | undefined; botInteractive?:boolean }): boolean {
  return o.origin === 'desk' && (!o.owner || o.owner === 'bot' && o.botInteractive === true) && o.role !== 'merger'
}

/** agentChat:start 首条的来源（任务 2）：渲染层自报的 origin 只认 desk / phone / assistant 三个字面值，其余（含缺省、auto、任意字符串）= host；
 *  会话有 owner（schedule / team / assistant）就按 owner 取更严的——渲染层说 desk 也不信 */
export function startTurnOrigin(rawOrigin: unknown, owner: unknown): TurnOrigin {
  if (owner === 'schedule' || owner === 'team' || owner === 'assistant') return owner
  return rawOrigin === 'desk' || rawOrigin === 'phone' || rawOrigin === 'assistant' ? rawOrigin : 'host'
}
