// src/main/agentChat/applyParams.ts
// 改模型 / 强度的内核——电脑的 `agentChat:setParams` 与手机的 `phoneSetParamsExternal` 共用（2026-10-28 从 session.ts 抽出）。
// 纯函数、端口注入：session.ts 把 stdin / ACP / 静默期接进来，这里只管「走哪条路、rec 怎么回写」，所以能单测。
//
// 会话内命令那条路：CLI 声明了 paramChange:'slash' 且进程还活着时，直接往 stdin
// 写 /model、/effort —— **不重启进程、不丢上下文**（重启要冷启动数秒，还得靠
// resume 把上下文接回来）。2026-08-17 实测确认 headless 下同样生效。
//
// **两件事都要做，缺一不可**：
//   ① 发命令 —— 让它在当前这个进程里立刻换过去；
//   ② 更新 rec.model/effort（当前值，不是 pending）—— 会话空闲回收后 restart
//      要靠它带上 --model/--effort，否则悄悄退回旧模型，而界面上还显示着新的。
//
// 判据是能力声明不是 CLI 名字。进程不在（已被空闲回收）时退回老路：记 pending，
// 下次 restart 带启动参数——两条路殊途同归。
// ACP 走 session/set_config_option：请求/响应，不用静默期、不用猜回执，也不用重启进程。
// rec 先照选的回写；对方没接受时 transport 回调 `paramsRefused`，由下面的 settleRefused 退回真在用的那个。
import { applyParamChange, type SessionRecord } from './sessionState.ts'

export interface ParamsPort {
  paramChange?: 'slash' | 'acp-config'
  /** ACP 通道（live.acp）；没连上 = undefined */
  acp?: { setParams(p: { model?: string; effort?: string }): void }
  /** 进程活着且 stdin 可写 */
  stdinAlive: boolean
  writeStdin(message: string): void
  /** 每条 slash 会引出一个带回执的 turn，逐个吞掉（session.ts 里接 silenceAfterSlash） */
  bumpSilence(sent: number): void
}

export function applyParamsTo(rec: SessionRecord, port: ParamsPort, clean: { model?: string; effort?: string }): SessionRecord {
  if (port.paramChange === 'acp-config' && port.acp) {
    port.acp.setParams(clean)
    return { ...rec, model: clean.model ?? rec.model, effort: clean.effort ?? rec.effort }
  }
  if (port.paramChange === 'slash' && port.stdinAlive) {
    let sent = 0
    if (clean.model) { port.writeStdin(`/model ${clean.model}`); sent++ }
    if (clean.effort) { port.writeStdin(`/effort ${clean.effort}`); sent++ }
    port.bumpSilence(sent)
    return { ...rec, model: clean.model ?? rec.model, effort: clean.effort ?? rec.effort }
  }
  return applyParamChange(rec, clean)
}

export interface ModelParams { model?: string; effort?: string }
export interface Settled { back: ModelParams; asked: ModelParams }

/** ACP 那条路先回写、后得知结果：对方没接受时把记录退回此刻真在用的（`inUse`，'' = 用对方自己的设置），不然工具栏停在被拒的那个、用量也记在它头上。
 *  只退还停在被拒值上的；等回话时又改过的不动。没有要退的回 null。`asked` = 退掉的原来是什么（见 Live.refusedParams） */
export function settleRefused(rec: ModelParams, tried: ModelParams, inUse: { model: string; effort: string }): Settled | null {
  const back: ModelParams = {}, asked: ModelParams = {}
  for (const key of ['model', 'effort'] as const) {
    if (tried[key] === undefined || (rec[key] ?? '') !== tried[key] || tried[key] === inUse[key]) continue
    back[key] = inUse[key]
    asked[key] = tried[key]
  }
  return Object.keys(back).length ? { back, asked } : null
}

/** 「新对话沿用上次选的」那份（偏好 lastModelChoice）也跟着退，不然每开一个新对话都拿被拒的再试一次、再报一次。
 *  只退还停在被拒值上的；记住的已经是另一个模型时整份不动——强度碰巧同名也是那个模型的。`model` = 这段对话此刻的模型（只有强度没成时拿它比）。没有要退的回 null */
export function keptAfterRefusal(kept: { model: string; effort: string } | undefined, { back, asked }: Settled, model: string | undefined): { model: string; effort: string } | null {
  if (!kept || kept.model !== (asked.model ?? model ?? '')) return null
  const next = { ...kept }
  for (const key of ['model', 'effort'] as const) if (asked[key] !== undefined && kept[key] === asked[key]) next[key] = back[key] ?? ''
  return next.model === kept.model && next.effort === kept.effort ? null : next
}
