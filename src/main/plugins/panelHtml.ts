// 插件面板 HTML 进渲染层之前的最后一道检查。**纯函数。**
//
// 2026-09-05 核对：渲染层 CSP 是 `script-src 'self'`，而 srcdoc / blob / data 文档
// **继承父页 CSP**，内联脚本必死。所以面板走自定义协议 `eas-plugin://<panelSession>/`，
// CSP 用**响应头**下发（不往 HTML 里注 meta——头比 meta 强，且不会和插件自己的 meta 取交集）。
// HTML 里若自带 CSP meta，**剥掉**：两条 CSP 取交集会把插件自己允许的东西也掐掉，行为难查。
import { PANEL_HTML_MAX_BYTES } from '../../shared/pluginProtocol.ts'
import { BLANK_CLICK_INTERACTIVE_SELECTOR } from '../../shared/blankClickSelector.ts'

export type PreparedHtml = { ok: true; html: string; headers: Record<string, string>; stripped: boolean } | { ok: false; why: string }

/** 面板的 CSP：不许外连、不许再嵌 frame、不许表单提交；脚本/样式只能内联。 */
// `'self'`（2026-11-13）= 面板自己那个 `eas-plugin://<会话>` 源，用来取 `/data/<相对路径>`：
// 插件**自己的**数据目录的只读映射（shared/panelDataUrl.ts + pluginHost 的协议处理）。
// **不是放开出站**：`'self'` 只是这块面板自己的会话源，别的会话 host 不同就是另一个源，外网更进不来；
// `connect-src 'none'` 一个字没动，所以 fetch / XHR / WebSocket 照旧全挡。
// 也**没加 `script-src 'self'`** —— 这条通道只端图片 / 视频 / 字体，端出来的 .js 面板也加载不成脚本。
const CSP_BASE = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob:;"
const CSP_REST = " font-src 'self' data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'"
/** 面板 CSP，**逐面板生成**（第 3a 期）：只有声明了 `permissions.media` 的**本地**面板才多一条 `media-src`，用来在面板里播它自己拼出来的代理视频
 *  （2026-11-13 起同时给 `'self'`，这样代理视频也能直接从插件数据目录取，不必再拼 blob）。
 *  不加 worker-src、不放开 connect-src、不放开任何外部 scheme（零出站不变）。别的插件的 CSP 里**没有** media-src（panelHtml.test.ts 钉着）。 */
export function panelCsp(opts: { media?: boolean } = {}): string {
  return CSP_BASE + (opts.media ? " media-src 'self' blob:;" : '') + CSP_REST
}
/** 不带任何额外权限的默认 CSP（旧常量；其他插件仍用它） */
export const PANEL_CSP = panelCsp({})

/** 这几条指令里的 `'self'` 指的是「面板自己那个源」（静态资源通道用）。`script-src` **不在**这张表里，永远不给。 */
const ORIGIN_DIRECTIVES = ['img-src', 'font-src', 'media-src']
const ORIGIN_RE = /^[a-z][a-z0-9+.-]*:\/\/[^\s;'"]+$/

/**
 * 把面板文档**自己那个具体来源**补进 CSP（2026-11-13，P2）。
 *
 * 为什么不能只靠 `'self'`：面板跑在 `sandbox="allow-scripts"`（**没有** allow-same-origin）的 iframe 里，
 * 它的 origin 是**不透明**的。Chromium 下 `'self'` 仍按文档 URL 匹配（电脑那条一直这么过的），
 * **WebKit 下不匹配** —— 2026-11-13 iOS 真机实测：面板里 `<img src="/panel/data/…">`
 * **一个请求都没发出去**（电脑侧探针 0 条），onerror 直接就来了。
 * 所以每个表面把自己的来源写明白，不靠引擎对 `'self'` 的解释：
 *   · 电脑 `eas-plugin://<会话>` · 手机网页 `https://<电脑的 host:port>` · iOS 面板 `eas-panel://desktop`（由 App 自己补，它才知道）
 *
 * 只动上面那三条指令，而且只在它们本来就有 `'self'` 时追加 —— 没有 `media-src` 的面板不会因此多出一条。
 */
export function panelCspWithOrigin(csp: string, origin: string): string {
  if (typeof csp !== 'string' || !csp || !ORIGIN_RE.test(origin)) return csp
  return csp.split(';').map((part) => {
    const name = part.trim().split(/\s+/)[0]?.toLowerCase()
    if (!name || !ORIGIN_DIRECTIVES.includes(name)) return part
    if (!/(^|\s)'self'(\s|$)/.test(part) || part.includes(origin)) return part
    return part + ' ' + origin
  }).join(';')
}

const META_CSP_RE = /<meta\s+[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi
const CANVAS_MODIFIER_BRIDGE = `<script>;(function(){
  var BLANK_SEL=${JSON.stringify(BLANK_CLICK_INTERACTIVE_SELECTOR)}
  ;['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel','RTCSessionDescription','RTCIceCandidate'].forEach(function(n){try{Object.defineProperty(window,n,{value:undefined,writable:false,configurable:false})}catch(e){}})
  var sel=false,pan=false
  function post(m,p){parent.postMessage(p?{jsonrpc:'2.0',method:m,params:p}:{jsonrpc:'2.0',method:m},'*')}
  function send(pressed){post('ui/notifications/canvas-zoom-modifier',{pressed:pressed})}
  addEventListener('keydown',function(e){if(e.key==='Control')send(true)},true)
  addEventListener('keyup',function(e){if(e.key==='Control')send(false)},true)
  function pt(e,b){var p={clientX:e.clientX,clientY:e.clientY,screenX:e.screenX,screenY:e.screenY};if(b)p.buttons=e.buttons;return p}
  function endPan(){if(pan){pan=false;post('ui/notifications/canvas-pan-end')}}
  addEventListener('blur',function(){send(false);endPan()},true)
  addEventListener('message',function(e){var d=e.data;if(e.source!==parent||!d||d.jsonrpc!=='2.0'||d.method!=='ui/notifications/canvas-selected')return;e.stopImmediatePropagation();if(d.params&&typeof d.params.selected==='boolean')sel=d.params.selected},true)
  function blank(e){try{var t=e.target;return!!(t&&t.closest)&&!t.closest(BLANK_SEL)}catch(x){return false}}
  addEventListener('pointerdown',function(e){if(!e.isTrusted)return;if(e.button===1){pan=true;post('ui/notifications/canvas-pan-start',pt(e))}else post('ui/notifications/canvas-select',{blank:blank(e),button:e.button,detail:e.detail,shiftKey:e.shiftKey,metaKey:e.metaKey,ctrlKey:e.ctrlKey,altKey:e.altKey})},true)
  addEventListener('mousedown',function(e){if(e.isTrusted&&e.button===1)e.preventDefault()},true)
  addEventListener('pointermove',function(e){if(pan&&e.isTrusted)post('ui/notifications/canvas-pan-move',pt(e,1))},true)
  addEventListener('pointerup',function(e){if(e.isTrusted&&e.button===1)endPan()},true)
  addEventListener('wheel',function(e){if(!e.isTrusted||(sel&&!e.ctrlKey))return;e.preventDefault();post('ui/notifications/canvas-wheel',{deltaX:e.deltaX,deltaY:e.deltaY,deltaMode:e.deltaMode,ctrlKey:e.ctrlKey,metaKey:e.metaKey,clientX:e.clientX,clientY:e.clientY})},{capture:true,passive:false})
})()</script>`

// 外部文件拖入（清单 drop，2026-10-12）：**只注入给声明了 drop 的本地面板**。文件从窗口边缘直接拖到 iframe 上时，
// 宿主文档一个拖拽事件都收不到（OOPIF），投放区就盖不上来。这里只在真实的、带 Files 的 dragenter 时告诉宿主「有文件拖进来了」，
// 不带任何数据（不读文件名 / 路径）；宿主据此盖上投放区，真正的 drop 由宿主自己的投放区收（还要 isTrusted）。插件伪造这条通知最多让投放区出现一下。
export const DROP_BRIDGE = `<script>;(function(){
  addEventListener('dragenter',function(e){var t=e.dataTransfer&&e.dataTransfer.types;if(e.isTrusted&&t&&Array.prototype.indexOf.call(t,'Files')>=0)parent.postMessage({jsonrpc:'2.0',method:'ui/notifications/canvas-file-drag'},'*')},true)
})()</script>`

// 宿主设计系统覆盖样式（2026-11-19，插件面板强制套用主程序设计系统 · Task 1）：圆角 / 字号 / 行高 / 段落间距。
// 数值抄自 `docs/architecture/15a-设计系统规范.md`：圆角 7px = `--radius-sm`、字号 12px = `--fs-sm`（文字按钮与输入框规格）、
// 行高 1.6 = `--lh-body`；唯独 `p` 的段落间距 8px 没有专门令牌，类比「组内条目间距」语义的 `--sp-4` 决定——这是这版
// 唯一一处没有现成令牌可抄的数值，记在这里，不要凭感觉改。这些数值和 base.css 没有实时同步，令牌值变了要有人回来手动改这个常量，
// 这是设计文档明确接受的代价。
export const HOST_THEME_STYLE = `<style>button,input,select,textarea{border-radius:7px!important;font-size:12px!important;line-height:1.6!important}p{margin-block:8px!important}</style>`

function injectCanvasModifierBridge(html: string, extra = ''): string {
  const bridge = CANVAS_MODIFIER_BRIDGE + extra
  if (/<head(?:\s[^>]*)?>/i.test(html)) return html.replace(/<head(?:\s[^>]*)?>/i, m => m + bridge)
  if (/<html(?:\s[^>]*)?>/i.test(html)) return html.replace(/<html(?:\s[^>]*)?>/i, m => m + '<head>' + bridge + '</head>')
  return html.replace(/^(<!doctype[^>]*>)?/i, m => m + '<head>' + bridge + '</head>')
}

// 宿主覆盖样式必须插在插件自己 `<head>` 内容**之后**（`</head>` 结束标签之前）——和上面
// `injectCanvasModifierBridge` 插在插件内容*之前*正好相反。CSS 层叠规则：两条规则优先级一样、
// 都带 `!important` 时，源码顺序更靠后的赢。插件如果自己也写了同样 `!important` 的规则，
// 插在插件内容之前就会被插件自己的规则顶掉，"默认强制生效"这个承诺就落空了。不复用
// `injectCanvasModifierBridge`，就是因为两者插入位置的语义是相反的。
// `/<\/head>/i.test(html)` 理论上永远为真（injectCanvasModifierBridge 已经保证产出里一定有 </head>），
// 但保留这个判据而不是假设一定成立——`replace` 找不到匹配时原样返回字符串，不抛错，是最便宜的
// 防御性写法，不需要再造一套"没有就现造一个 <head>"的逻辑。
function injectHostThemeStyle(html: string): string {
  return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, HOST_THEME_STYLE + '</head>') : html
}

export function preparePanelHtml(html: string, maxBytes = PANEL_HTML_MAX_BYTES, opts: { media?: boolean; /** 声明了 drop 的本地面板：多注入 DROP_BRIDGE（CSP 不变） */ drop?: boolean; /** 插件声明跳过宿主主题覆盖块（Task 3 接线，这里只管开关本身） */ customTheme?: boolean } = {}): PreparedHtml {
  if (typeof html !== 'string' || !html.trim()) return { ok: false, why: '面板 HTML 为空' }
  const bytes = Buffer.byteLength(html, 'utf8')
  if (bytes > maxBytes) return { ok: false, why: `面板 HTML ${Math.round(bytes / 1024)}KB，超过上限 ${Math.round(maxBytes / 1024)}KB` }
  const stripped = META_CSP_RE.test(html)
  const bridged = injectCanvasModifierBridge(stripped ? html.replace(META_CSP_RE, '') : html, opts.drop ? DROP_BRIDGE : '')
  const out = opts.customTheme ? bridged : injectHostThemeStyle(bridged)
  if (Buffer.byteLength(out, 'utf8') > maxBytes) return { ok: false, why: '面板 HTML 加入宿主交互桥后超过上限' }
  return {
    ok: true,
    html: out,
    stripped,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': panelCsp({ media: opts.media }),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store'
    }
  }
}
