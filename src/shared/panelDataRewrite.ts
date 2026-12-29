// 面板 HTML 里的 `/data/…` 改写成手机表面的带会话前缀（2026-11-13，P2）。**纯函数。**
//
// 为什么非改写不可：面板的约定是 `<img src="/data/封面.png">`（电脑上这个绝对路径落在
// `eas-plugin://<会话>/` 这个源里，天然就是本会话的数据目录）。手机上所有面板共用一个 HTTP 源，
// 同样一行 HTML 会打到 `/data/封面.png` —— 服务端不知道是哪块面板要的，只能 404。
// 两条都试过，都不行：
//   · 让面板自己判断再拼前缀 —— 那就又多一条「写给作者的隐藏规矩」，作者在电脑上测通就不会想到手机（G3 的老毛病）；
//   · 在面板里注脚本运行时改 DOM —— 浏览器的预扫描器会在脚本跑之前就把 `<img>` 的请求发出去，改了也来不及。
// 所以在**发给手机之前**就把 HTML 里的这些位置改掉，面板一个字都不用改。
//
// **只改 URL 位置**：引号、`(`（`url(...)`）、`=`（不带引号的属性）、`, `（srcset）后面紧跟的 `/data/`。
// 正文里零散写着的 `/data/` 不动（最多是一句话里的路径被改掉，不影响渲染，但还是别碰）。
// 运行时在 JS 里拼出来的 URL 这里看不见 —— 那条靠握手里的 `experimental.eas.dataUrl.base`
// （shared/panelDataUrl.ts 的 `phonePanelDataBase`），两条合起来才算一条完整通道。

import { PANEL_DATA_PREFIX } from './panelDataUrl.ts'

/** 只在这几个字符后面的 `/data/` 才当 URL。`'"\`` 是三种引号，`(` 是 `url(...)`，`=` 是不带引号的属性，`,` 是 srcset 的第二项起。 */
const AT_URL_POSITION = /(["'`(=]|,\s*)\/data\//g

/**
 * 把 `html` 里 URL 位置上的 `/data/` 换成 `prefix`（形如 `/panel/data/<会话>/`）。
 * `prefix` 不以 `/data/` 结尾也没关系 —— 它整段替换掉前缀，相对路径部分原样保留。
 */
export function rewritePanelDataUrls(html: string, prefix: string): string {
  if (typeof html !== 'string' || !html) return ''
  if (typeof prefix !== 'string' || !prefix || prefix === PANEL_DATA_PREFIX) return html
  return html.replace(AT_URL_POSITION, (_m, lead: string) => lead + prefix)
}
