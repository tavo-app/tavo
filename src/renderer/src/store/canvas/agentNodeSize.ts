/** 新建 AI 节点的默认尺寸：宽 768 不变；高 750（2026-10-10：从 547 提到 750，默认可见内容行数翻倍）。
 * 底部两行并排、输入框收紧之后，消息区从 254px 到 312px，剩下的靠高度补到 ≥509px（= 原来的 2 倍）。
 * 屏幕边距保持不变；Frame 装饰按缩放换算成世界单位预留。小屏视口高度不够时仍按视口限高（cap），
 * 所以「翻倍」只在视口高 ≥ ~850px（缩放 100%）时成立，见 docs/architecture/10d 的 2026-10-10 条目。
 * 不作用于已保存节点、手动调整、分屏、字号。 */
export const AGENT_NODE_DEFAULT = {w:768, h:750}
export function agentNodeSize(viewWidth: number, viewHeight: number, zoom: number): {w:number;h:number} {
  const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1
  const cap = (value:number, margin:number, fallback:number):number =>
    Number.isFinite(value) && value > margin ? Math.min(fallback, Math.floor((value-32)/scale-margin)) : fallback
  return {w:Math.max(1,cap(viewWidth,32,AGENT_NODE_DEFAULT.w)),h:Math.max(1,cap(viewHeight,100,AGENT_NODE_DEFAULT.h))}
}
