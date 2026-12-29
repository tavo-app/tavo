// 手机首页的对话树要的、会话列表（collectSessions）里没有的两样：派出去的成员、Bot 对话；外加每段对话是哪家 AI。
// 层级与归属全由看板那份模型推（board/boardTree.ts），这里只挑字段。纯函数，handoffs.test.ts 钉着。
import type { BoardChat } from '../board/boardTree.ts'
import { isWaiting } from '../status/statusTag.ts'
import { brandIdOf } from '../../../../shared/phoneParams.ts'

export interface PhoneHandoff {
  kind: 'member' | 'bot'
  projectId: string
  /** 会话号；Bot 没在运行就没有，手机按 historyKey 打开 */
  sessionId?: string
  /** 只有 Bot 有：这段对话的编号（bot-chat:…），没在运行也能凭它看历史 */
  historyKey?: string
  /** 只有 Bot 有：头像的图 id（用 brands 动作取，见 botFaces.ts） */
  face?: string
  nodeId?: string
  title: string
  /** 同动态的三态；空闲不给 */
  state?: 'approval' | 'running' | 'done'
  at: number
  /** 派它的那段：手机按节点 id 认，没有再按会话号认（隔一层的成员，父也是成员，没有节点） */
  parentNodeId?: string
  parentSessionId?: string
}
export interface PhoneHandoffs {
  rows: PhoneHandoff[]
  /** 节点 id 与会话号 → 品牌 id（图用 brands 动作取） */
  brands: Record<string, string>
}

export function collectHandoffs(chats: readonly BoardChat[], cliOf: (c: BoardChat) => string | undefined, faceOf: (c: BoardChat) => string | undefined = () => undefined): PhoneHandoffs {
  const byKey = new Map(chats.map((c) => [c.key, c]))
  const brands: Record<string, string> = {}
  const rows: PhoneHandoff[] = []
  for (const c of chats) {
    const cli = cliOf(c) ?? c.resumeCli ?? c.paneCli
    if (cli) for (const id of [c.nodeId, c.sessionId]) if (id) brands[id] = brandIdOf(cli)
    if (c.kind !== 'member' && c.kind !== 'bot') continue
    const up = c.parentKey ? byKey.get(c.parentKey) : undefined
    const face = c.kind === 'bot' ? faceOf(c) : undefined
    rows.push({
      kind: c.kind, projectId: c.projectId, ...(c.sessionId ? { sessionId: c.sessionId } : {}), ...(c.nodeId ? { nodeId: c.nodeId } : {}), title: c.title,
      ...(c.kind === 'bot' ? { historyKey: c.key } : {}), ...(face ? { face } : {}),
      ...(c.state ? { state: c.state.top !== 'done' && isWaiting(c.state.top, c.state.attn) ? 'approval' as const : c.state.top } : {}), at: c.at,
      ...(up?.nodeId ? { parentNodeId: up.nodeId } : {}), ...(up?.sessionId ? { parentSessionId: up.sessionId } : {})
    })
  }
  return { rows, brands }
}
