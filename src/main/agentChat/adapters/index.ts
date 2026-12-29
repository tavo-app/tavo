// adapter 注册表。就是一个数组加两个查询函数——**这里不许写任何 CLI 特有逻辑**
// （不许出现 `if (id === 'claude')` 这类分支）。加一个新 CLI = 新增一个 adapter 文件
// + 在下面的数组里补一行，UI 不用改一行。这条判据是整个「通用前端」能不能成立的关键。
//
// 通用 ACP agent 不在数组里写死（ACP 通用化 P2b 任务 3a）：开关 `experimentalAcpAgents` 开着时，已放出的声明
// （`acp/agentsFlag.ts` 的 `releasedAcpDecls()`）按 `adapters/acp.ts` 摆成 adapter、**追加在全部内置之后**；未验证的不进
// （设置页「更多 agent」另走只读目录 `agentChat:acpCatalog`）。**开关关 = 今天**：没有已放出的就返回下面那个数组本身
// （同一个引用、同一份对象，`adapters.test.ts` 钉着）。
// 来源里「已放出」却用不了的声明（缺 `exec`、bin 是 npx、透传 EAS_*、顶着名单里某家的名字换了程序…）按 `acp/declUsable.ts` 的
// `acpDeclUsable` 过滤掉 —— 一份坏声明不许让整张表连带抛错、拖垮内置三家的 `getAdapter`（P2b 任务 12，任务 3a 复核 Minor 1）。
// 起会话要的声明（`acp/profiles.ts` 的 `acpProfilesFor`）用同一个判据（P2d）。

import type { CliAdapter } from '../../../shared/agentChat.ts'
import { releasedAcpDecls } from '../acp/agentsFlag.ts'
import { acpDeclUsable } from '../acp/declUsable.ts'
import { acpAdapterFor } from './acp.ts'
import { claudeAdapter } from './claude.ts'
import { codexAdapter } from './codex.ts'
import { ompAdapter } from './omp.ts'

/** **顺序有意义，omp 必须排最后（内置三家里）。**
 *
 *  三条路都取「第一个可用的 CLI」：`AgentChatView.tsx` 的空态默认、手机端
 *  `phone/provider.ts`、团队派活。omp 是随包的、`available` 恒真 —— 排前面会让
 *  **只登了 Claude 的老用户**升级当天每个新会话都被换成 omp。
 *  这条由 `adapters.test.ts` 的一条断言钉住（判据是 `bundled` 能力位，不是 id）。
 *  ACP adapter 追加在 omp 后面，不参与这条（它们不随包；「新 agent 要选过一次才参与默认挑选」是任务 10 的事）。 */
const ADAPTERS: CliAdapter[] = [claudeAdapter, codexAdapter, ompAdapter]

export function listAdapters(): CliAdapter[] {
  const released = releasedAcpDecls().filter(acpDeclUsable)
  if (!released.length) return ADAPTERS
  return [...ADAPTERS, ...released.map(acpAdapterFor)]
}

export function getAdapter(id: string): CliAdapter | undefined {
  return listAdapters().find((a) => a.id === id)
}
