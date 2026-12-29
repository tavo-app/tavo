// 「这一下点在非交互区域（= 空白）」用的选择器里，**与宿主无关的那一半**。零 import，主进程与渲染层都用。
//
// 为什么要单独拿出来：判这件事的有两处，而它们不在同一个文档里 ——
//   · 宿主自己的模块（画布节点、停靠面板周围的 chrome）：`features/canvas/blankClickDeselect.ts` 的 INTERACTIVE_SELECTOR
//     = 这一份 ＋ 宿主专属的几类（终端、代码编辑器、节点标题栏与缩放把手——那些类名只在宿主文档里存在）；
//   · 插件面板内部：面板是 OOPIF，宿主文档收不到里面的任何指针事件（hostPointerTracker.ts 的真机探针），
//     只能由注入桥（`src/main/plugins/panelHtml.ts`）在 iframe 里自己判、把结果当一个布尔报回来。
// 两边写两份迟早脱节（给宿主加了一类自绘控件，面板里同样的控件却还被当成空白、点一下模块就取消高亮），所以共用这一份。
// 面板里没有终端 / 编辑器 / 节点把手，宿主专属那几类不往这里放。
export const BLANK_CLICK_INTERACTIVE_SELECTOR = [
  'a[href]', 'button', 'input', 'textarea', 'select', 'option', 'label', 'summary', 'details',
  'video', 'audio', 'canvas', 'iframe', 'webview', 'embed', 'object', 'svg a',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="button"]', '[role="tab"]', '[role="menuitem"]', '[role="menuitemcheckbox"]', '[role="menuitemradio"]',
  '[role="textbox"]', '[role="slider"]', '[role="checkbox"]', '[role="switch"]', '[role="radio"]',
  '[role="link"]', '[role="option"]', '[role="combobox"]', '[role="listbox"]', '[role="scrollbar"]', '[role="spinbutton"]',
  '[draggable="true"]', '[data-no-deselect]'
].join(', ')
