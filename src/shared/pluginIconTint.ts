/** 单色线条图标（SVG 里画笔用 `currentColor`，内置插件都是这种）。当 `<img>` 显示时 `currentColor` 只能解析成黑色，
 *  暗色主题、悬停高亮的深底上就看不见了（2026-10-04 右键插件菜单实测）—— 这类图标改用 CSS mask 按文字颜色上色。
 *
 *  **放在 shared 是因为三边都要它**：画布 / 对话芯片（渲染层 `features/canvas/pluginLogos.tsx` 再导出一次）、
 *  手机面板清单（主进程 `shared/phonePanel.ts` 算好 `iconMono` 交给手机页，手机页自己解不了 base64 也不该解）。
 *  纯函数，不 import electron / fs / net。 */
export function isTintableSvg(url: string): boolean {
  if (!url.startsWith('data:image/svg+xml')) return false
  const comma = url.indexOf(',')
  if (comma < 0) return false
  const head = url.slice(0, comma), body = url.slice(comma + 1)
  try {
    const text = head.includes(';base64') ? atob(body) : decodeURIComponent(body)
    return /currentColor/i.test(text)
  } catch {
    return false
  }
}
