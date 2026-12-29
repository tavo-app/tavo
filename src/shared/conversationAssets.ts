// 会话资产架的只读投影。只描述宿主已经记录的产出/修改，不认证路径、打开文件、写历史或推断丢失的事件。
// 工作根、项目和存档身份须由调用方提供；这里的展示 key 不是文件权限或可跨项目重放的凭证。
import type { TurnOutput } from './turnOutput.ts'

export interface ConversationAssetOwner {
  projectId: string
  rootKey: string
  historyKey: string
}
interface ReceiptTurn {
  role: 'user' | 'assistant'
  seq?: number
  outputs?: readonly TurnOutput[]
  modified?: readonly TurnOutput[]
  /** 这一轮新生成的文件：命令 / 脚本执行后扫目录看出来的（2026-12-10）。观察所得，归属不保证 */
  created?: readonly TurnOutput[]
  /** 编辑工具回执里写成的新文件：确定是这段对话写的（2026-12-15 从 created 里分出来） */
  written?: readonly TurnOutput[]
}
export interface ConversationAssetSource {
  /** 缺序号的旧回执仅能浏览，不以数组下标冒充持久来源。 */
  seq: number | null
  action: 'produced' | 'modified'
  at: number
  /** 有回执（放上画板 / 编辑工具写成）= true；只是回复前后看目录变化推出来的 = false（2026-12-15 资产归属 C 方案） */
  confirmed: boolean
}
export interface ConversationAsset {
  key: string
  output: TurnOutput
  sources: ConversationAssetSource[]
  /** 只是一条供宿主重新校验的候选；不等于文件可读。 */
  latestStableSource: ConversationAssetSource | null
  /** 任一来源有回执就算确定；全是看变化推出来的 = 可能相关，右挂默认收起 */
  confirmed: boolean
}
/** 先按轮次再按时间：编辑工具的回执没有时间，只有轮次 */
const later = (a: ConversationAssetSource, b: ConversationAssetSource): number =>
  a.seq !== null && b.seq !== null && a.seq !== b.seq ? a.seq - b.seq : a.at - b.at
type Entry = { output: TurnOutput; source: ConversationAssetSource }

export function assetsForConversation(owner: ConversationAssetOwner | null | undefined, turns: readonly ReceiptTurn[]): ConversationAsset[] {
  if (!owner?.projectId?.trim() || !owner.rootKey?.trim() || !owner.historyKey?.trim()) return []
  const assets = new Map<string, Map<string, Entry>>()
  for (const [i, turn] of turns.entries()) {
    if (turn.role !== 'assistant') continue
    const seq = typeof turn.seq === 'number' && Number.isSafeInteger(turn.seq) && turn.seq >= 0 ? turn.seq : null
    // 旧档下标只在本次投影内区分两条没有 seq 的回执，不导出、不据此恢复或转移。
    const slot = seq !== null ? 's:' + seq : 'view:' + i
    const collect = (outputs: readonly TurnOutput[] | undefined, action: ConversationAssetSource['action'], confirmed: boolean): void => {
      for (const output of outputs ?? []) {
        if (!output.path?.trim() || !Number.isFinite(output.at)) continue
        let events = assets.get(output.path)
        if (!events) { events = new Map(); assets.set(output.path, events) }
        const old = events.get(slot)
        // 与回复末尾口径相同：某轮“放上画板”优先于该轮“修改”；重复回放不能逆转此结论。
        // 同一轮里同一个文件既有回执又被看见：只升不降，不能因为后看到的那条把「确定」盖成「可能」
        if (old && (old.source.action !== action ? action === 'modified' : old.source.at >= output.at)) {
          if (confirmed && !old.source.confirmed) old.source = { ...old.source, confirmed }
          continue
        }
        events.set(slot, { output, source: { seq, action, at: output.at, confirmed: confirmed || !!old?.source.confirmed } })
      }
    }
    collect(turn.written, 'produced', true)
    collect(turn.created, 'produced', false)
    collect(turn.outputs, 'produced', true)
    collect(turn.modified, 'modified', false)
  }
  const rows: ConversationAsset[] = []
  for (const [path, entries] of assets) {
    const events = [...entries.values()].sort((a, b) => later(a.source, b.source))
    const sources = events.map(e => e.source)
    let latestStableSource: ConversationAssetSource | null = null
    for (const source of sources) if (source.seq !== null) latestStableSource = source
    rows.push({
      key: JSON.stringify([owner.projectId, owner.rootKey, owner.historyKey, path]),
      output: { ...events[events.length - 1].output },
      sources,
      latestStableSource,
      confirmed: sources.some((x) => x.confirmed)
    })
  }
  // 等时保持原回执顺序，不依赖区域设置，不更改输入数组。
  return rows.sort((a, b) => later(b.sources[b.sources.length - 1], a.sources[a.sources.length - 1]))
}
