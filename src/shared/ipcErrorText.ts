/** 主进程 handler 抛的错到了渲染层会被 Electron 包成 "Error invoking remote method 'x': Error: <message>"。
 *  主进程抛的那句若本来就是词典里给用户看的话（如 dialogs.projects.unreadable），渲染层用这个剥掉前缀再显示。 */
export function ipcErrorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  return msg.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '')
}
