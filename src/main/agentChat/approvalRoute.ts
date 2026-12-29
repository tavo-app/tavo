// 审批链路在 mcpBridge 里的路由逻辑：hook 脚本 POST /agent-approval/request 阻塞等决定，
// 渲染层经 IPC（session.ts 的 agentChat:resolveApproval）把决定写回来 —— **没有 HTTP 版**（2026-10-12 删除，原因见 mcpBridge.ts）。
//
// 背景（task-7-brief）：mcpBridge.ts 已经在 127.0.0.1 监听、用 x-eas-token 鉴权，这里只提供
// 两个端点各自需要的逻辑，由 mcpBridge.ts 的请求处理直接调用（同一进程内的函数调用，
// 不是再起一次 HTTP）。哪条 approvalId 对应哪个等待者，全放在本文件的模块级 Map 里。
//
// 边界（审查后补，修复轮）：本文件只负责「把 hook 送来的完整 payload 留住、并且能被订阅」——
// **不产出 ChatEvent，不 import createApprovalRegistry，不碰任何"会话"概念**。
// 谁来订阅、怎么把 payload 转成带 title/detail/kind 的 approval.request 事件推给渲染层，
// 是下一个任务（会话进程管理）的事，见下面的 onApprovalRequest。这条边界是特意划的：
// 早先的实现把 payload 解析出来只取了 approvalId 就丢弃，tool_name/tool_input/cwd
// ——审批卡片要显示的全部内容——全没了；修复时的诱惑是"干脆在这里也把 registry 接上"，
// 但那样会把 session 概念拖进这一层，所以只做到"留住数据 + 可订阅"为止。
//
// hookResponseBody 与 APPROVAL_TIMEOUT_MS 的正本在 resources/agent-hooks/responseBody.mjs（2026-12-06 起）：
// hook 脚本是独立 Node 进程、只能用 .mjs，引不到这份 TS；反过来这里引 .mjs 没问题，所以正本放 hook 那侧、这里直接转导出。
// 原来两边各写一份、靠注释互相钉死（.superpowers/sdd/2026-08-14-会话内核/progress.md Ruling 2 当时裁定接受的重复），已收成一份；
// approvalRoute.test.ts 断言两边是同一个函数。hook 的 fetch 兜底超时 HOOK_FETCH_TIMEOUT_MS 也在那份里由它派生。

import type { HookPayload } from './approvalRegistry.ts'
import { APPROVAL_TIMEOUT_MS, hookResponseBody } from '../../../resources/agent-hooks/responseBody.mjs'
import { isOwnCardToolName } from '../../shared/chatCard.ts'
import { isOwnCloudExecutionToolName } from '../../shared/cloudExecution.ts'
import { isOwnRemoteTaskToolName } from '../../shared/cloudTasks.ts'
import { isOwnDesktopToolName } from '../../shared/desktop.ts'

export type ApprovalDecision = 'allow' | 'deny'

/** 审批等待的超时上限，也是实际生效的上限。**兜底一律是 deny**，所以这个值不能短到
 *  让用户还在看卡片时就被自动拒绝——不短于一分钟（下面测试锁死）。取 5 分钟：参考
 *  mcpBridge.ts 里 wiki_archive_plan 的 10 分钟先例（同样是「等人在界面上点确认」的
 *  场景），但审批卡片比归档计划更轻量，5 分钟已经给足反应时间。
 *
 *  Task 7 审查阶段已实测：Claude Code 自身的 PreToolUse hook 在**没有显式声明 timeout
 *  字段**时不会在 60 秒掐断——真实测过让 hook 睡 70 秒，Claude 仍正常等到并拿到 allow、
 *  文件真的建了。所以不需要给 hookInstall.ts 装的条目额外加 timeout 字段（最初怀疑
 *  "Claude 侧会先在 60 秒超时"是错的，已被实测推翻）。
 *
 *  值本身定义在 resources/agent-hooks/responseBody.mjs（hook 与主进程共用的唯一一份），
 *  hook 的 fetch 兜底超时（HOOK_FETCH_TIMEOUT_MS）在那里由它加 10 秒派生。 */
export { APPROVAL_TIMEOUT_MS }

/** 把任意输入归一化成决定。**兜底一律是 deny**——这是整条审批链路的安全底线：
 *  拿不到明确的 'allow'（值缺失、类型不对、拼错、被篡改）就一律当拒绝处理。
 *  前端崩了或用户没看见时默默放行一次写文件/跑命令，是这里最不能犯的错。 */
export function normalizeDecision(d: unknown): ApprovalDecision {
  return d === 'allow' ? 'allow' : 'deny'
}

/** hook 响应体：Claude Code 认的那个形状（实测确认过，见 task-7-brief）。正本在 resources/agent-hooks/responseBody.mjs，这里直接转导出同一个函数。 */
export { hookResponseBody }

/** 从 hook 送来的原始请求体里取 tool_use_id，充当 approvalId（与 Task 3 的
 *  ApprovalRegistry 用同一个键，approvalRegistry.ts 里也是拿它当 approvalId）。
 *  形状上是 HookPayload，但这是外部进程经网络送进来的数据，运行时当 unknown 处理、
 *  不假设一定合法。 */
export function approvalIdOf(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return ''
  const id = (payload as Partial<HookPayload>).tool_use_id
  return typeof id === 'string' ? id : ''
}

interface PendingApproval {
  /** hook 送来的完整原始 payload（不只是 approvalId）。上一轮审查的 Important 发现：
   *  这份数据曾经被解析出来又立刻丢弃，只留 approvalId，审批卡片需要显示的
   *  tool_name/tool_input/cwd 全没了。现在原样留着，通过 onApprovalRequest() 广播出去，
   *  由订阅方（Task 8 的 session.ts）喂给 approvalRegistry.ts 的
   *  createApprovalRegistry().fromHook()，转成带 title/detail/kind 的 approval.request
   *  事件推给渲染层——那一步转换需要认识"会话"，不是这一层的责任。 */
  payload: HookPayload
  resolve: (v: { decision: ApprovalDecision; reason: string }) => void
}

// approvalId → 等待中的请求（含原始 payload + resolver）。一个 approvalId 同一时刻只应该
// 有一个等待者（Claude 对同一次工具调用只起一个 hook 进程）；万一并发到达，后一次
// waitForApproval 会顶掉前一个等待者的引用，先到的那个不会串话——它自己的定时器仍在跑，
// 会在超时后独立兜底为 deny，只是永远等不到 resolveApproval 命中（这种情况理论上不应该发生）。
const waiters = new Map<string, PendingApproval>()

type ApprovalRequestListener = (payload: HookPayload) => void
const listeners = new Set<ApprovalRequestListener>()

/** 订阅"有一个新的审批请求到达、正在等决定"。回调拿到 hook 送来的完整 payload——
 *  这是本文件唯一对外广播 payload 的地方。**只负责广播，不做任何转换**：不产出
 *  ChatEvent，不认识"会话"是什么。订阅方（目前是 Task 8 的 session.ts）拿到 payload 后
 *  自己决定喂给哪个会话的 createApprovalRegistry()。
 *
 *  返回一个取消订阅函数。**通知发生在等待者已经登记进 waiters 之后**（见 waitForApproval
 *  内部顺序）——这样即使订阅方的回调里同步调用 resolveApproval，也一定能命中，不会
 *  因为"请求还没登记"被误判成"没有这个 approvalId"（下面有测试锁这个顺序）。 */
export function onApprovalRequest(cb: ApprovalRequestListener): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

type ApprovalSettledListener = (approvalId: string, decision: ApprovalDecision) => void
const settledListeners = new Set<ApprovalSettledListener>()

/** 订阅"某个审批已经敲定"——不管敲定的原因是渲染层调用 resolveApproval()，还是等待
 *  超时触发的兜底 deny，都会广播到这里（2026-08-14 全分支评审 I1）。
 *
 *  存在的理由：修复前，session.ts 的 IPC 处理直接拿渲染层"想要"的 decision 发
 *  approval.resolved 事件，但 resolveApproval() 完全可能因为这个 approvalId 已经超时
 *  而返回 false——hook 脚本那边其实已经拿到 deny 退出。旧实现无视这个 false，照样把
 *  渲染层想要的 decision 当真相发出去：事件流断言"已批准"，事实却是"已拒绝"，正面
 *  违反本项目"执行结果只信事件"这条硬约束。现在 approval.resolved 事件只能由这里
 *  广播的、真正敲定的结果驱动。
 *
 *  返回一个取消订阅函数，与 onApprovalRequest 同一个形状。 */
export function onApprovalSettled(cb: ApprovalSettledListener): () => void {
  settledListeners.add(cb)
  return () => settledListeners.delete(cb)
}

function notifySettled(approvalId: string, decision: ApprovalDecision): void {
  for (const cb of settledListeners) cb(approvalId, decision)
}

/** 挂起等待一个决定：登记等待者（含完整 payload）、起一个超时定时器、广播给订阅者，
 *  返回的 Promise 会在「被 resolveApproval() 命中」或「超时」之一发生时 settle。
 *  **超时兜底固定是 deny。** payload 里取不到合法 tool_use_id 时立即兜底 deny、
 *  不登记也不广播——没有 key 的请求没法被 resolve，登记了也只会占内存等到超时，
 *  广播出去也没人能拿它去调 resolveApproval。
 *  timeoutMs 默认取 APPROVAL_TIMEOUT_MS，暴露成参数只是为了让测试不必真等 5 分钟。 */
export function waitForApproval(
  payload: unknown,
  timeoutMs: number = APPROVAL_TIMEOUT_MS
): Promise<{ decision: ApprovalDecision; reason: string }> {
  const approvalId = approvalIdOf(payload)
  if (!approvalId) {
    return Promise.resolve({ decision: 'deny', reason: '请求缺少 tool_use_id' })
  }
  const hookPayload = payload as HookPayload
  // 宿主自己的卡片工具只往对话里摆一张卡、不改任何东西：免审（否则「摆一张卡」前先弹一张审批卡）。
  // 判据精确到 mcp__eas-term__card_*，别的 MCP 服务器起同名工具不享受免审。见 shared/chatCard.ts。
  if (isOwnCardToolName(hookPayload.tool_name)) return Promise.resolve({ decision: 'allow', reason: '' })
  // execution_run/execution_status 同理免审：这两个工具只在 cloudExecution().enabled() 时才会
  // 被模型看到（mcpBridge.ts 的 tools/list 过滤），已经是服务端策略闸过的——命令本身跑在远端
  // 隔离沙箱里，不是本机；每次调用都弹一张审批卡会让云执行失去「自主远程执行」这个设计目的
  // （Codex 的云执行同样不需要逐次审批）。判据同样精确到 mcp__eas-term__execution_*。
  // remote_task_* 同一判据（同样只在云轮次列出）；派活另有每台机器的远程 AI 同意卡，本机文件只在用户点「拉回」时才改。
  // 精确到 mcp__eas-term__remote_task_(start|status|cancel)，见 shared/cloudTasks.ts。
  if (isOwnCloudExecutionToolName(hookPayload.tool_name) || isOwnRemoteTaskToolName(hookPayload.tool_name)) return Promise.resolve({ decision: 'allow', reason: '' })
  // 操作电脑：没授权的对话一步都做不了，要紧的动作另有主进程的点头卡（desktop/tools.ts）；再逐次审批就没法用了
  if (isOwnDesktopToolName(hookPayload.tool_name)) return Promise.resolve({ decision: 'allow', reason: '' })
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      waiters.delete(approvalId)
      // 超时也要广播——不广播的话 session.ts 那边的 per-session pending 条目会永远留着，
      // 用户事后才点的「允许/拒绝」会被误当成真实决定重新发一次事件（I1）。
      notifySettled(approvalId, 'deny')
      resolve({ decision: 'deny', reason: '等待超时，TAVO 没能在限定时间内收到人工决定' })
    }, timeoutMs)
    waiters.set(approvalId, {
      payload: hookPayload,
      resolve: (v) => {
        clearTimeout(timer)
        resolve(v)
      }
    })
    // 必须在登记之后才通知订阅者——见上面 onApprovalRequest 的顺序说明
    for (const cb of listeners) cb(hookPayload)
  })
}

/** 渲染层给出的决定写回来。命中一个仍在等待的 approvalId 才返回 true 并 settle 对应的
 *  Promise；不在表里（已超时 / 已经被回过一次 / 压根没有这个请求）返回 false，
 *  不抛异常——调用方（session.ts 的 IPC 处理）据此决定返回值。
 *  decision 经 normalizeDecision 兜底、reason 非字符串时归一化成空串，
 *  不直接信任渲染层传来的原始值。 */
export function resolveApproval(approvalId: unknown, decision: unknown, reason: unknown): boolean {
  const w = typeof approvalId === 'string' && approvalId ? waiters.get(approvalId) : undefined
  if (!w) return false
  waiters.delete(approvalId as string)
  const d = normalizeDecision(decision)
  // 广播真正敲定的结果——session.ts 的 approval.resolved 事件从这里驱动，不再由 IPC
  // 返回路径自己拿"渲染层想要的值"去造事件（I1）。
  notifySettled(approvalId as string, d)
  w.resolve({ decision: d, reason: typeof reason === 'string' ? reason : '' })
  return true
}
