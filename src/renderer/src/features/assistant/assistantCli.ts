import type { CliInfo } from '../../../../shared/agentChat.ts'
import { isKnownAgentId, UNATTENDED_AGENT_IDS } from '../../../../shared/agentIds.ts'
import { ASSISTANT_CLI_KEY } from './assistantConv.ts'

const unattended = (id: string): boolean => (UNATTENDED_AGENT_IDS as readonly string[]).includes(id)

/** 下一段新助手对话用哪个 AI。没记过 = TAVO harness；已有选择不覆盖。
 *  记的是声明表里的 ACP agent（开关开着时选过、或旧数据）→ 当没记过、回 omp（不改存档）；
 *  别的值（内置三家、谁都不认识的）照原样返回，由调用方照今天的办法处理（清单里找不到就不用它）。
 *  `phone/provider.ts` 与 `assistantChat.ts` 都经这里读，一并覆盖。 */
export function readAssistantCli(): string {
  let id: string
  try { id = localStorage.getItem(ASSISTANT_CLI_KEY) || 'omp' } catch { return 'omp' }
  return isKnownAgentId(id) && !unattended(id) ? 'omp' : id
}

export function writeAssistantCli(id: string): void {
  try { localStorage.setItem(ASSISTANT_CLI_KEY, id) } catch { /* localStorage 不可用时仅影响下次选择 */
  }
}

/** 助理「用哪个 AI」菜单能列的：只留无人值守名单里的，顺序与对象照原列表（开关关时清单只有内置三家，原样返回） */
export function assistantCliChoices(clis: readonly CliInfo[]): CliInfo[] {
  return clis.filter((c) => unattended(c.id))
}
