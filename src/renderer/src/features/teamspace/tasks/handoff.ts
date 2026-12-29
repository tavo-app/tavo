// handoffToAgent：把 handoffCore 的纯流程接到真实 store（规格 §三 / §七，2b / 2c 消费这个入口）。
// **任务文字进 agent 输入框只经这里**（03b 团队任务「任务永不自动执行」）：新对话只用 addAgentNode / openAgentPane 的 draft，
// 已有对话只用 draftTargets.appendDraftTo；这个文件不得出现任何发送入口（handoffNoSend.test.ts 扫源码钉着）。
import { selectHandoffScope, revokeHandoffScope } from './handoffScope.ts'
import { kindOf } from './handoffCore.ts'
import { useStore } from '../../../store'
import { collectLeaves } from '../../../layout'
import { t as tr } from '../../../i18n.ts'
import { focusInputOf, hasInputFocus } from '../../../store/inputFocusTargets.ts'
import { spaceOfFrame } from '../../../../../shared/spaces.ts'
import { appendDraftTo, hasDraftTarget } from '../../../store/draftTargets.ts'
import { getCardsSnapshot } from '../cards/cardsStore.ts'
import { cardTitleOf } from '../cards/TeamCard.tsx'
import { getRoomStatusSnapshot } from '../roomStatusStore.ts'
import { teamViewOf } from '../teamViewModel.ts'
import { bindHandoff, lastPickedProject, resolvedBindingOf, rememberPickedProject, lastPickedAgent, rememberPickedAgent, type HandoffBinding } from './handoffBindings.ts'
import { runHandoff, type HandoffDeps, type HandoffOpts, type HandoffResult } from './handoffCore.ts'
import { handoffKey, runExclusive } from './handoffLock.ts'
import { handoffCandidates, lastPlainProjectOf } from './handoffProjects.ts'
import { requestHandoffPick } from './handoffPick.ts'
import { preselectAgent } from './handoffAgents.ts'
import { probeTeamAgents, listTeamAgents, globalLastTeamAgent } from '../../team/teamCliProbe.ts'
import { focusAfterFill, showBinding, type ShowApi } from './handoffShow.ts'
import { markImported } from './importedStore.ts'
import { closeTaskPanel, openTaskDetail } from './taskPanelActions.ts'
import { sendTaskMsg } from './taskOps.ts'
import { canWriteTasks, newMsgId, taskPerspectiveOf } from './tasksModel.ts'
import { getTasksSnapshot } from './tasksStore.ts'

export type { HandoffMode, HandoffOpts, HandoffProject, HandoffResult } from './handoffCore.ts'

const WAIT_MS = 2000
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** 轮询直到 cond 成立或超时（输入框登记是挂载后的 effect，切空间 / 开节点之后要等一等） */
async function waitFor(cond: () => boolean, ms = WAIT_MS): Promise<boolean> {
  const end = Date.now() + ms
  for (;;) { if (cond()) return true; if (Date.now() >= end) return false; await sleep(50) }
}
const allLeafIds = (): string[] => useStore.getState().tabs.flatMap((t) => collectLeaves(t.root).map((l) => l.id))
const nodeOfLeaf = (leafId: string): { frameId: string; nodeId: string } | null => {
  for (const f of useStore.getState().canvas.frames) { const n = f.nodes.find((x) => x.leafId === leafId); if (n) return { frameId: f.id, nodeId: n.id } }
  return null
}
/** 切到这条对话（调用顺序在 handoffShow.showBinding：先平移、再切画布视图、最后选中——默认视图 = 分屏的空间不会被切回分屏） */
const showApi: ShowApi = {
  viewMode: () => useStore.getState().viewMode,
  setViewMode: (m) => useStore.getState().setViewMode(m),
  activeSpaceId: () => useStore.getState().canvas.activeSpaceId,
  setActiveSpace: (id) => useStore.getState().setActiveSpace(id),
  nodeOfLeaf,
  spaceOfFrame: (frameId) => { const s = useStore.getState(); return s.canvas.frames.some((f) => f.id === frameId) ? spaceOfFrame(frameId, s.canvas.frames, s.projects, s.spaces) : null },
  focusCanvasNode: (frameId, nodeId) => useStore.getState().focusCanvasNode(frameId, nodeId),
  setCanvasSel: (keys) => useStore.getState().setCanvasSel(keys),
  tabOfLeaf: (leafId) => { const t = useStore.getState().tabs.find((x) => collectLeaves(x.root).some((l) => l.id === leafId)); return t ? { id: t.id, projectId: t.projectId } : null },
  setActiveProject: (id) => useStore.getState().setActiveProject(id),
  setActiveTab: (id) => useStore.getState().setActiveTab(id)
}
const show = (b: HandoffBinding): boolean => showBinding(showApi, b)
/** 写入失败（抛错）一律当「没填进去」：调用方据此给「复制文字」兜底，而不是静默丢 */
async function safely<T>(f: () => Promise<T | null>): Promise<T | null> {
  try { return await f() } catch { return null }
}

const deps: HandoffDeps = {
  me: (spaceId) => {
    const s = useStore.getState()
    const space = s.spaces.find((x) => x.id === spaceId)
    const st = getRoomStatusSnapshot()
    if (!space || !st) return null
    const p = taskPerspectiveOf(teamViewOf(space, st, Date.now(), { selfName: '' }), getTasksSnapshot(spaceId))
    return p ? { id: p.me, role: p.role, canWrite: canWriteTasks(p) } : null
  },
  task: (spaceId, taskId) => getTasksSnapshot(spaceId).tasks.find((x) => x.id === taskId) ?? null,
  roomName: (spaceId) => useStore.getState().spaces.find((x) => x.id === spaceId)?.name ?? '',
  cardTitle: (spaceId, cardId) => { const c = getCardsSnapshot(spaceId).cards.find((x) => x.id === cardId); return c ? cardTitleOf(c) || null : null },
  start: (spaceId, taskId) => sendTaskMsg(spaceId, { id: newMsgId(), type: 'start', task: taskId, payload: {} }),
  candidates: () => { const s = useStore.getState(); return handoffCandidates({ spaces: s.spaces, projects: s.projects, frames: s.canvas.frames }) },
  lastPicked: lastPickedProject,
  lastPlainProject: () => { const s = useStore.getState(); return lastPlainProjectOf(s.spaces, s.lastProjectBySpace) },
  rememberPicked: rememberPickedProject,
  // 重启后 leafId 变了（落盘剥掉、materialize 重新生成）：按 frameId + nodeId 找回节点当前的 leafId 并重新落盘，找不到再按旧 leafId 判断
  binding: (kind, spaceId, taskId) => resolvedBindingOf(kind, spaceId, taskId, useStore.getState().canvas.frames),
  bind: bindHandoff,
  leafAlive: (leafId) => allLeafIds().includes(leafId),
  pick: (req) => requestHandoffPick(req),
  defaultAgent: async (kind) => preselectAgent(await probeTeamAgents().catch(() => listTeamAgents()), { last: lastPickedAgent(kind), globalLast: globalLastTeamAgent() }),
  rememberAgent: rememberPickedAgent,
  openNew: (p, draft, cli) => safely(async () => {
    const s = useStore.getState()
    if (s.viewMode === 'canvas' && p.frameId) {
      const leafId = await s.addAgentNode(p.frameId, { draft, cli })
      return leafId ? { leafId, frameId: p.frameId, nodeId: nodeOfLeaf(leafId)?.nodeId ?? null } : null
    }
    // 分屏模式 / 项目没有 Frame：在该项目开分屏对话并预填（同「合并到主干」的回退做法）；切过去的事交给 reveal
    const leafId = await s.openAgentPane({ projectId: p.projectId, draft, cli })
    // 分屏里开的一般没有画布节点 → nodeId = null，绑定不跨重启；万一已经有节点（两视图共享 leaf）就照样记上
    if (!leafId || !allLeafIds().includes(leafId)) return null
    const at = nodeOfLeaf(leafId)
    return { leafId, frameId: at?.frameId ?? null, nodeId: at?.nodeId ?? null }
  }),
  append: (b, text) => safely(async () => {
    revokeHandoffScope(b.leafId)
    if (!hasDraftTarget(b.leafId)) {
      // 输入框还没登记（对话没挂载完 / 在看不见的空间里）：先切过去再等一等；没等到就回 null → 「没填进去」+ 复制文字
      closeTaskPanel()
      show(b)
      if (!(await waitFor(() => hasDraftTarget(b.leafId)))) return null
    }
    return appendDraftTo(b.leafId, text)
  }),
  reveal: (b, info) => {
    closeTaskPanel()
    show(b)
    // 键盘焦点放进输入框：等登记 → 等两帧（追加的文字渲染完，光标才落在追加后的末尾）→ 聚焦；没等到就算了，文字已经在里面
    void focusAfterFill({ waitFor: (c) => waitFor(c), ready: () => hasInputFocus(b.leafId), raf: (cb) => { requestAnimationFrame(cb) }, focus: () => focusInputOf(b.leafId) })
    // 绑定的项目已被删除 / 没有名字：用不带项目名的说法，不显示空「」
    const parts = [info.projectName
      ? tr(info.appended ? 'teamTasks.handoff.toastAppended' : 'teamTasks.handoff.toastNew', { project: info.projectName })
      : tr(info.appended ? 'teamTasks.handoff.toastAppendedNoName' : 'teamTasks.handoff.toastNewNoName')]
    if (info.busy) parts.push(tr('teamTasks.handoff.toastBusy'))
    if (info.skipped) parts.push(tr('teamTasks.handoff.toastSkipped', { n: info.skipped }))
    if (info.truncated) parts.push(tr('teamTasks.handoff.toastTruncated', { n: info.truncated }))
    useStore.getState().showSpaceToast({
      text: parts.join(' · '),
      actions: [{ label: tr('teamTasks.handoff.back'), run: () => { useStore.getState().setActiveSpace(info.spaceId); openTaskDetail(info.spaceId, info.taskId) } }]
    })
  },
  markImported: (spaceId, taskId, ids) => {
    const t = getTasksSnapshot(spaceId).tasks.find((x) => x.id === taskId)
    if (t) markImported(spaceId, taskId, t.entries.filter((e) => ids.includes(e.id)))
  },
  now: () => Date.now()
}

/** 「开始并交给我的 agent」（mode:'start'）/「交给我的 agent」（'handoff'）/「导入批注」（'import'）。只预填，绝不发送。
 *  全局同一时刻只跑一次（runHandoff 自己没有重入保护、选择器全局唯一）：已经有一次在跑 → { ok:false, reason:'busy' }，什么都不做 */
export async function handoffToAgent(spaceId: string, taskId: string, opts: HandoffOpts): Promise<HandoffResult> {
  const out = await runExclusive(handoffKey(spaceId, taskId), opts.mode, () => runHandoff(deps, spaceId, taskId, opts))
  if (out.ran && out.value.ok) {
    const node = nodeOfLeaf(out.value.leafId)
    await selectHandoffScope({ agentLeafId: out.value.leafId, ...(node ? { agentNodeId: node.nodeId } : {}), kind: kindOf(opts.mode), spaceId, taskId }).catch(() => undefined)
  }
  return out.ran ? out.value : { ok: false, reason: 'busy' }
}
