// 重启后重建分屏标签页时，标题从节点名来（节点名是唯一来源）。纯函数，node --test 直接跑。
// 只归一化（去控制字符、去首尾空白），**不截断**：存量更长的名字不动，只有新输入受 clampName 限制。
import { normalizeName } from '../../../../shared/names.ts'

export function restoredTabTitle(name: string | undefined): string | null {
  if (typeof name !== 'string') return null
  return normalizeName(name) || null
}
