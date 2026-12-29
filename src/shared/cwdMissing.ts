/** 终端指定的工作目录不存在时，主进程抛出的错误标记。
 *  Electron 的 invoke 会把报错包成 "Error invoking remote method 'x': Error: <message>"，
 *  所以渲染层只能靠字符串里的标记认。 */
export const CWD_MISSING_TAG = 'EAS_CWD_MISSING'

export function cwdMissingError(path: string): Error {
  return new Error(`${CWD_MISSING_TAG}:${path}`)
}

/** 认出 cwdMissingError（含被 Electron 包装过的）→ 取回路径；认不出返回 null。 */
export function missingCwdOf(err: unknown): string | null {
  const msg = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  const i = msg.indexOf(CWD_MISSING_TAG + ':')
  if (i < 0) return null
  const path = msg.slice(i + CWD_MISSING_TAG.length + 1).split('\n')[0]
  return path || null
}
