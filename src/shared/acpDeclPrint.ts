// 一份 agent 声明的指纹（ACP 通用化 P2d）：真机跑的是哪一份就记哪一份，跑完再改（先问的规则、环境变量、版本范围…）证据作废。
// 跑完才按结果填的四样不算在内（`signInOptional` 还只管界面给不给登录入口，不改它怎么跑）。**只给放行测试 `acpAgents.release.test.ts` 与真机脚本 `scripts/verify-acp-real.mjs` 用，产品代码不引用。**
import { createHash } from 'node:crypto'

import type { AcpAgentDecl } from './acpAgentDecl.ts'

const FILLED_AFTER_THE_RUN = new Set(['release', 'imageGenBlocked', 'constraints', 'signInOptional'])

export function declPrint(d: AcpAgentDecl): string {
  const rest = Object.entries(d).filter(([k]) => !FILLED_AFTER_THE_RUN.has(k)).sort(([a], [b]) => (a < b ? -1 : 1))
  return createHash('sha256').update(JSON.stringify(rest)).digest('hex').slice(0, 16)
}
