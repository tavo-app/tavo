// 编排模板的「岗位先后」小示意图（选项瓷片第 3 期 a）：一个岗位一个小方块，谁等谁用线连起来。
// 坐标由 templateFlow.ts 算；这里只画。装饰性的：对读屏隐藏（岗位名单在瓷片的说明里念），颜色全走令牌。
import { useMemo } from 'react'
import { FLOW_H, FLOW_ROW_H, FLOW_ROW_W, FLOW_W, flowLayout, type FlowAgent } from './templateFlow'
import './templateFlow.css'

/** size：tile = 瓷片的预览槽（132 × 77 的画布）；row = 行式单选的行头（85 × 37，按自己的尺寸重新算坐标，不是缩小大图） */
export function TemplateFlowSketch({ agents, size = 'tile' }: { agents: readonly FlowAgent[]; size?: 'tile' | 'row' }): JSX.Element {
  const [w, h] = size === 'row' ? [FLOW_ROW_W, FLOW_ROW_H] : [FLOW_W, FLOW_H]
  const lay = useMemo(() => flowLayout(agents, w, h), [agents, w, h])
  return (
    <span className={`tm-flow tm-flow--${size}`} aria-hidden="true">
      <svg viewBox={`0 0 ${lay.width} ${lay.height}`} preserveAspectRatio="xMidYMid meet" focusable="false">
        {lay.edges.map((e) => {
          const mid = (e.x1 + e.x2) / 2
          return <path key={`${e.from}>${e.to}`} className="tm-flow-edge" d={`M${e.x1} ${e.y1}C${mid} ${e.y1} ${mid} ${e.y2} ${e.x2} ${e.y2}`} />
        })}
        {lay.nodes.map((n) => <rect key={n.role} className="tm-flow-node" x={n.x} y={n.y} width={n.w} height={n.h} />)}
      </svg>
    </span>
  )
}
