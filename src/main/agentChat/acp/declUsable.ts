// 「这份 ACP 声明能不能用」的唯一判据（ACP 通用化 P2d，终审 A M3）：agent 清单（`adapters/index.ts`）与起会话要的声明
// （`acp/profiles.ts`）都问这里。以前清单只看写得对不对、起会话还另看「这家只认名单里那个程序」，两处不一样时用户选得到、一发就报错。
//
//   · 首批名单（`shared/acpAgents.ts`）里有的 id，只认名单里写的那个可执行文件：同名换了 bin 的不算，免得别的程序顶着这家的名字起来。
//     **每次现核、不缓存**：同一个声明对象事后被改了 bin，也不会拿到先前的结论
//   · 声明本身过 `validateAcpAgentDecl`（npx、透传 EAS_*、注入类变量……都过不了）。按声明对象缓存，坏的只记一次日志
//     （清单调得很勤）。校验文案是中文、只进日志不上界面
// electron-free（`acp/electronFree.test.ts` 钉着）。
import { validateAcpAgentDecl, type AcpAgentDecl } from '../../../shared/acpAgentDecl.ts'
import { acpDecl } from '../../../shared/acpAgents.ts'

const wellFormed = new WeakMap<AcpAgentDecl, boolean>()

export function acpDeclUsable(decl: AcpAgentDecl): boolean {
  const listed = acpDecl(decl.id)
  if (listed && decl.exec?.bin !== listed.exec.bin) return false
  const cached = wellFormed.get(decl)
  if (cached !== undefined) return cached
  const check = validateAcpAgentDecl(decl)
  if (!check.ok) console.warn(`[acp] released declaration ${JSON.stringify(String(decl.id))} is malformed, left out of the adapter list: ${check.errors.join('; ')}`)
  wellFormed.set(decl, check.ok)
  return check.ok
}
