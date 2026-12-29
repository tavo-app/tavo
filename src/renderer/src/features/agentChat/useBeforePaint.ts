// 助手正文的 DOM 后处理一律在「提交之后、绘制之前」做（2026-11-26，P4 流式淡入；实验报告 docs/2026-11-26-流式文字淡入-实验报告.html）。
//
// 原来链接化（useLinkify）和插件芯片（usePluginChips）在 useEffect 里、绘制之后才跑。流式淡入（useStreamFade）要拆文本节点，
// 而且必须在绘制前包好（放到绘制后，新字会先全亮一帧、再变透明淡入，反而闪一下）；可链接化和芯片都按「单个文本节点」匹配，
// 被拆开的网址会被认成两个错链接（实验 4 轮撞上 1 轮）。所以三个都挪到绘制前、按这个顺序执行：
// 链接化先在完整的文字上认出网址和路径，芯片其次（03b：芯片排在 useLinkify 之后、跳过 .ac-link），淡入最后。
// React 同一个组件里的 layout effect 按声明顺序执行，旧一轮的清理也都在新一轮执行之前做完 ——
// 所以 MessageTurn 里这三个 hook 的先后就是执行顺序，**别调换**。
import { useEffect, useLayoutEffect } from 'react'

/** 浏览器里就是 useLayoutEffect；服务端渲染（MessageList 的 renderToStaticMarkup 测试）里退回 useEffect：React 18 对服务端的 useLayoutEffect 会报警告，反正两者在服务端都不执行 */
export const useBeforePaint: typeof useLayoutEffect = typeof document === 'undefined' ? useEffect : useLayoutEffect
