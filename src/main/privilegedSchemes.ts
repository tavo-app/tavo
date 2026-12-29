// 自定义协议的特权登记处（2026-10-05）。
// Electron 的 protocol.registerSchemesAsPrivileged **只认最后一次调用**：分几处各调一次时，
// 前面几次的 secure / supportFetchAPI / stream / corsEnabled 全部丢失（standard 还在，所以表面看不出来）。
// 实测 Electron 42：两次调用时第一个协议 isSecureContext=false、fetch 失败；合成一次两个都正常。
// 所以各模块只登记，index.ts 在 ready 之前调一次 commitPrivilegedSchemes()。
import type { CustomScheme } from 'electron'

const pending: CustomScheme[] = []
let committed = false

export function declarePrivilegedScheme(scheme: CustomScheme): void {
  if (committed) throw Error(`协议 ${scheme.scheme} 登记太晚：特权协议已经注册过了`)
  if (pending.some((s) => s.scheme === scheme.scheme)) throw Error(`协议 ${scheme.scheme} 重复登记`)
  pending.push(scheme)
}

export function commitPrivilegedSchemes(register: (schemes: CustomScheme[]) => void): readonly CustomScheme[] {
  if (committed) throw Error('特权协议只能注册一次')
  committed = true
  register([...pending])
  return pending
}
