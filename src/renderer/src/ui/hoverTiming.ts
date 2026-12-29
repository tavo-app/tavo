// 信息分级暴露的时序常量（2026-10-15，规范见 docs/architecture/15a-设计系统规范.md「信息分级暴露」）。
//   L1 悬停面板：鼠标停留 HOVER_SHOW_MS 才出现，离开后留 HOVER_LEAVE_MS 宽限（让鼠标能移进面板）。
//   纯文字 tooltip（data-tip）：TOOLTIP_DELAY_MS 才出现。
// CSS 侧（只靠 :hover 的小气泡）用 base.css 的 --hover-show / --hover-leave，两边由 hoverTiming.test.ts 钉住同值。
// 灵动岛是独立窗口，自带一套（main/island/island.ts LEAVE_MS），不引用这里。
export const HOVER_SHOW_MS = 120
export const HOVER_LEAVE_MS = 150
export const TOOLTIP_DELAY_MS = 360
