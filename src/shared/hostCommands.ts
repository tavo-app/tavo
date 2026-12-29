// 宿主命令（只在电脑上有意义的斜杠命令，spec D3）：电脑输入框用它吃掉命令操作控件；手机发来的一律拒（P3 再按清单开放）。
// 单独成文件是为了两边共用一份：SlashPicker 的 consumeCommand 与主进程 enqueueExternal 不能各写一个正则。
import { parseTeamCommand } from './teamCommand.ts'

export const HOST_SLASH_RE = /^\/(mention|model|effort|compact)\s*$/

export function isHostCommand(text: string): boolean {
  const t = text.trim()
  return HOST_SLASH_RE.test(t) || parseTeamCommand(t) !== null
}
