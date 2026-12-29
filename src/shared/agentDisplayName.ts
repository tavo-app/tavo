// 界面上显示 agent 名字的唯一出处。手上有 CliInfo 的地方仍优先 cli.displayName；只有 id 时走这里。
// 「claude → Claude Code」查表不写比较：这是协调者 CLI 的完整产品名（不是消费级 Claude 聊天服务）。
import { harnessLabel } from './roleBinding.ts'

const productNames: Record<string, string> = { claude: 'Claude Code' }

export function agentDisplayName(id: string | null | undefined): string {
  if (!id) return ''
  if (Object.hasOwn(productNames, id)) return productNames[id]
  return harnessLabel(id)
}
