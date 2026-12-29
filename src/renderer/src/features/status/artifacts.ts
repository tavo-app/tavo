
export type ArtifactKind = 'report' | 'image' | 'file' | 'web'

export interface PtyArtifact {
  frameId: string
  nodeId: string
  title: string
  kind: ArtifactKind
  at: number
}

/** 单个对话最多挂这么多条未读文件；超出时丢最旧的（和画布内容上限同一个思路，别让一个长对话把面板撑爆） */
export const ARTIFACT_CAP = 20

/** 同一个节点再次被放进来（AI 复用已有预览）只刷新时间和标题，不重复挂 */
export function addArtifact(list: readonly PtyArtifact[] | undefined, a: PtyArtifact): PtyArtifact[] {
  const rest = (list ?? []).filter((x) => x.nodeId !== a.nodeId)
  return [...rest, a].slice(-ARTIFACT_CAP)
}

export function removeArtifact(list: readonly PtyArtifact[] | undefined, nodeId: string): PtyArtifact[] {
  return (list ?? []).filter((x) => x.nodeId !== nodeId)
}

/** 只留下画布上还存在的节点：用户手动关掉的预览不该再当「待审阅」挂着 */
export function liveArtifacts(list: readonly PtyArtifact[] | undefined, alive: (frameId: string, nodeId: string) => boolean): PtyArtifact[] {
  return (list ?? []).filter((x) => alive(x.frameId, x.nodeId))
}

// ── 状态转移（纯函数，uiSlice 直接套用；放这里是为了 node 下能不拉整个 store 就单测）──

export interface ClearState {
  attentionPtys: string[]
  ptyApproval: Record<string, unknown>
  ptyBackground: Record<string, unknown>
  approvalSentAt: Record<string, unknown>
  ptyArtifacts: Record<string, PtyArtifact[]>
}

function dropKey<T>(obj: Record<string, T>, key: string): Record<string, T> {
  if (!(key in obj)) return obj
  const { [key]: _drop, ...rest } = obj
  return rest
}

/** 母项的完成态整体清掉（连带审批解析、后台标记、回复已读）。
 *  审批解析一起清：提醒消了还留着旧选项，下次灵动岛会画出上一轮的按钮，点下去写回的是对不上号的序号。 */
export function fullClear<S extends ClearState>(s: S, ptyId: string): Partial<S> {
  return {
    attentionPtys: s.attentionPtys.filter((p) => p !== ptyId),
    ptyApproval: dropKey(s.ptyApproval, ptyId),
    ptyBackground: dropKey(s.ptyBackground, ptyId),
    approvalSentAt: dropKey(s.approvalSentAt, ptyId)
  } as Partial<S>
}

/**
 * 用户对这条任务做过一次真实的点击选中 / 键盘输入（或点了状态面板行、灵动岛「跳转」）：整条提示一次清掉，连文件子项一起。
 * 有提醒 → 母项 + 文件都清；没有提醒但挂着文件（AI 在这一轮中途放进来的）→ 只清文件；两者都没有 → 空操作（返回 null，调用方免一次无谓的 set）。
 */
export function applyClearAttention<S extends ClearState>(s: S, ptyId: string): Partial<S> | null {
  const attention = s.attentionPtys.includes(ptyId)
  const hasFiles = !!s.ptyArtifacts[ptyId]?.length
  if (!attention && !hasFiles) return null
  const arts = { ptyArtifacts: dropKey(s.ptyArtifacts, ptyId) }
  return (attention ? { ...fullClear(s, ptyId), ...arts } : arts) as Partial<S>
}

/** 系统收尾（不是用户读了）：只清提醒那一套，文件子项原样保留 */
export function applySettleAttention<S extends ClearState>(s: S, ptyId: string): Partial<S> | null {
  return s.attentionPtys.includes(ptyId) ? fullClear(s, ptyId) : null
}

/** 看过 / 忽略一个文件。它是最后一个未读文件时，整条提示一起清（成果都看过了） */
export function applyDismissArtifact<S extends ClearState>(s: S, ptyId: string, nodeId: string): Partial<S> | null {
  const list = s.ptyArtifacts[ptyId]
  if (!list?.some((x) => x.nodeId === nodeId)) return null
  const rest = removeArtifact(list, nodeId)
  const arts = rest.length ? { ...s.ptyArtifacts, [ptyId]: rest } : dropKey(s.ptyArtifacts, ptyId)
  if (!rest.length && s.attentionPtys.includes(ptyId)) return { ...fullClear(s, ptyId), ptyArtifacts: arts } as Partial<S>
  return { ptyArtifacts: arts } as Partial<S>
}

export function applyReadAll<S extends ClearState>(s: S, ptyId: string): Partial<S> | null {
  const arts = dropKey(s.ptyArtifacts, ptyId)
  if (s.attentionPtys.includes(ptyId)) return { ...fullClear(s, ptyId), ptyArtifacts: arts } as Partial<S>
  return arts === s.ptyArtifacts ? null : ({ ptyArtifacts: arts } as Partial<S>)
}

/** 画布上节点消失了（关掉 / 删除）：对应的文件条目同步丢掉。没有需要丢的就原样返回同一个对象（订阅里据此判断要不要 set） */
export function pruneDeadArtifacts(all: Record<string, PtyArtifact[]>, alive: (frameId: string, nodeId: string) => boolean): Record<string, PtyArtifact[]> {
  let changed = false
  const out: Record<string, PtyArtifact[]> = {}
  for (const [k, list] of Object.entries(all)) {
    const kept = list.filter((a) => alive(a.frameId, a.nodeId))
    if (kept.length !== list.length) changed = true
    if (kept.length) out[k] = kept
  }
  return changed ? out : all
}
