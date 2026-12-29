// 「在用」的会话上报（2026-10-20，档位 P3 会话预算）：对话看得见、或输入框里有草稿的会话，主进程超出会话上限时不收它的进程。
// 每个对话的输入框（ChatToolbar）登记一个判断函数；这里每 30 秒问一遍、把在用的 id 报给主进程（agentChat:inUse）。
// 登记变化后 1 秒内补报一次，免得新开的对话要等一个周期。主进程 90 秒收不到报告就当「不知道」，一律不收。
const probes = new Map<string, () => boolean>()
const REPORT_MS = 30_000
let timer: ReturnType<typeof setInterval> | null = null
let soon: ReturnType<typeof setTimeout> | null = null

function report(): void {
  const ids: string[] = []
  for (const [id, inUse] of probes) {
    try { if (inUse()) ids.push(id) } catch { ids.push(id) } // 判断出错就当在用：宁可不收
  }
  void window.api.agentChat.inUse(ids).catch(() => {})
}

function reportSoon(): void {
  if (soon) return
  soon = setTimeout(() => { soon = null; report() }, 1000)
}

/** 登记一个会话的「在用」判断；返回注销函数。同一会话再登记会覆盖 */
export function registerChatInUse(sessionId: string, inUse: () => boolean): () => void {
  probes.set(sessionId, inUse)
  if (!timer) timer = setInterval(report, REPORT_MS)
  reportSoon()
  return () => {
    if (probes.get(sessionId) === inUse) probes.delete(sessionId)
    reportSoon()
  }
}
