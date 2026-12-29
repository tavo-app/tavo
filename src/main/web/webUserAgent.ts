
/** 去掉 ` <应用名>/<版本>`（应用名取自 app.getName 的 token 形式）与 ` Electron/<版本>` */
export function stripAppTokens(ua: string, appName: string): string {
  const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  let out = ua.replace(/\sElectron\/\S+/g, '')
  for (const name of new Set([appName, appName.replace(/\s+/g, '-'), appName.replace(/\s+/g, '')])) {
    if (name) out = out.replace(new RegExp('\\s' + esc(name) + '\\/\\S+', 'g'), '')
  }
  return out.replace(/\s{2,}/g, ' ').trim()
}
