// 状态账的渲染层半边：把「当前信号」折算成要写进账的标记集合，以及启动时的恢复计划。
// 纯函数（不引 store / electron）。账文件的清洗规则在 shared/statusLedger.ts，存储在 main/tracking/statusLedger.ts。
import type { LedgerKind, LedgerMark, LedgerMarks, LedgerWas } from '../../../../shared/statusLedger.ts'
import { isBotTaskId } from './botActivity.ts'
import { locate, trackedIds } from './machine.ts'
import type { LocateCtx, RawSignals } from './machine.ts'
import { isRestoredId, keyOfRestored, restoredId } from './restored.ts'

export interface LedgerSignals extends RawSignals {
  /** 「后台运行中」标记（AI 对话说完了、后台任务还在跑） */
  ptyBackground?: Record<string, unknown>
}

function classify(id: string, raw: LedgerSignals): { kind: LedgerKind; was: LedgerWas } {
  const asking = raw.ptyAsking?.[id] as { kind?: string } | undefined
  if (asking) return { kind: 'unfinished', was: asking.kind === 'card' ? 'card' : 'approval' }
  if (raw.runningPtys.includes(id)) return { kind: 'unfinished', was: raw.ptyBackground?.[id] ? 'background' : 'running' }
  if (raw.ptyApproval[id]) return { kind: 'unfinished', was: 'approval' }
  if (raw.ptyBackground?.[id]) return { kind: 'unfinished', was: 'background' }
  return { kind: 'done', was: 'done' }
}

/** 当前信号 → 账。优先级 asking > running > attention（与 statusOf 一致）；没有画布节点的任务不记；
 *  恢复项（restored:）原样保留，但同一节点上有真实信号时真实信号优先。
 *  `prev` 是上次写出去的集合：类别没变就沿用旧的 at，免得每次写账时间都在漂。 */
export function marksFromSignals(
  raw: LedgerSignals,
  ctx: LocateCtx,
  restoredInfo: Record<string, LedgerMark>,
  prev: LedgerMarks | undefined,
  now: number
): LedgerMarks {
  const live: LedgerMarks = {}
  const carried: LedgerMarks = {}
  for (const id of trackedIds(raw)) {
    if(isBotTaskId(id))continue // Its own revisioned receipts are restored; never replay a synthetic completion.
    if (isRestoredId(id)) {
      const info = restoredInfo[id]
      // 运行期节点被删了就不再带（否则账里留着幽灵，直到下次重启才被 planRestore 丢）
      const [fid, nid] = keyOfRestored(id).split('|')
      if (info && ctx.frames.some((f) => f.id === fid && f.nodes.some((n) => n.id === nid))) carried[keyOfRestored(id)] = info
      continue
    }
    const loc = locate(id, ctx)
    if (!loc?.frameId || !loc.nodeId) continue
    const key = `${loc.frameId}|${loc.nodeId}`
    const c = classify(id, raw)
    const old = prev?.[key]
    live[key] = { ...c, title: loc.term, at: old && old.kind === c.kind && old.was === c.was ? old.at : now }
  }
  return { ...carried, ...live }
}

export interface RestorePlan {
  ids: string[]
  info: Record<string, LedgerMark>
  /** 合成 id → 记账时刻，写进 ptyTiming.lastDoneAt（排序用） */
  timing: Record<string, number>
  /** 落得下去的账项（节点已删的不在里面）——作为 useStatusLedger 的「上次写出去的集合」 */
  keepMarks: LedgerMarks
}

/** 账 → 恢复计划。**只按画布数据判断节点还在不在**：节点已删的丢弃（不留幽灵提醒）；
 *  标签（leaf）还没建好时 locate 暂时找不到，那不是节点没了——照样恢复，标签出现后自然显示。
 *  （按 locate 丢的话，启动时标签晚于画布一拍就会把整条账项永久丢掉。） */
export function planRestore(marks: LedgerMarks, ctx: LocateCtx): RestorePlan {
  const plan: RestorePlan = { ids: [], info: {}, timing: {}, keepMarks: {} }
  for (const [key, mark] of Object.entries(marks)) {
    const id = restoredId(key)
    const [fid, nid] = key.split('|')
    if (!ctx.frames.some((f) => f.id === fid && f.nodes.some((n) => n.id === nid))) continue
    plan.ids.push(id)
    plan.info[id] = mark
    plan.timing[id] = mark.at
    plan.keepMarks[key] = mark
  }
  return plan
}

const norm = (m: LedgerMarks | undefined): string =>
  JSON.stringify(Object.keys(m ?? {}).sort().map((k) => [k, m![k]]))

/** 要不要把这一版标记发给主进程。账没读回来前永远不发（否则启动瞬间的空信号会把账清空）；没变化不发。 */
export function shouldPut(ledgerReady: boolean, next: LedgerMarks, lastSent: LedgerMarks | undefined): boolean {
  if (!ledgerReady) return false
  return norm(next) !== norm(lastSent)
}

/** 闲置恢复（候选窗口接管）路径：主进程里的会话还活着，只恢复 done；unfinished 会说「已中断」是假话。 */
export function restoreFilter(marks: LedgerMarks, onlyDone: boolean): LedgerMarks {
  if (!onlyDone) return marks
  return Object.fromEntries(Object.entries(marks).filter(([, m]) => m.kind === 'done'))
}

/** 项目里「在等你的」全是恢复来的「上次没处理完」的项目 id（侧栏红点提示字据此不说「任务完成」）。 */
export function interruptedOnlyProjects(
  attentionPtys: readonly string[],
  restoredInfo: Readonly<Record<string, LedgerMark>>,
  ctx: LocateCtx
): string[] {
  const verdict = new Map<string, boolean>()
  for (const id of attentionPtys) {
    const pid = locate(id, ctx)?.projectId
    if (!pid) continue
    verdict.set(pid, (verdict.get(pid) ?? true) && isRestoredId(id) && restoredInfo[id]?.kind === 'unfinished')
  }
  return [...verdict].filter(([, only]) => only).map(([pid]) => pid)
}
