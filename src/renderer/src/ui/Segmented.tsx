import { useEffect, useLayoutEffect, useRef, type ReactNode, type Ref } from 'react'
import { createSegmentedSelection } from './segmentedSelectionMotion.ts'

// 2–4互斥取值；默认保持旧静态绘制。动效仅由明确的设置调用者选择接入。
export interface SegmentedOption<V> { value: V; label: ReactNode; icon?: ReactNode }
interface SegmentedProps<V> {
  label: string
  value: V
  options: SegmentedOption<V>[]
  disabled?: boolean
  onPick: (v: V) => void
  className?: string
  selectionMotion?: boolean
}
function renderSegmented<V extends string | boolean>(p:SegmentedProps<V>,ref?:Ref<HTMLDivElement>,plate?:ReactNode):JSX.Element {
  const buttons=p.options.map(o=>(
    <button key={String(o.value)} type="button" data-value={String(o.value)} aria-pressed={o.value===p.value}
      disabled={p.disabled} onClick={()=>p.onPick(o.value)}>
      {o.icon}
      {p.selectionMotion?<span className="ui-seg-label">{o.label}</span>:o.label}
    </button>
  ))
  return <div ref={ref} className={p.className?'ui-seg '+p.className:'ui-seg'} role="group" aria-label={p.label}
    data-seg-motion={p.selectionMotion?'':undefined} children={plate?[plate,...buttons]:buttons} />
}
const useCommitEffect=typeof window==='undefined'?useEffect:useLayoutEffect
function MovingSegmented<V extends string | boolean>(p:SegmentedProps<V>):JSX.Element {
  const root=useRef<HTMLDivElement>(null),plate=useRef<HTMLSpanElement>(null)
  const motion=useRef<ReturnType<typeof createSegmentedSelection>|null>(null)
  useCommitEffect(()=>{
    if(!root.current||!plate.current)return
    const controller=createSegmentedSelection(root.current,plate.current);motion.current=controller
    return ()=>{controller.dispose();if(motion.current===controller)motion.current=null}
  },[])
  useCommitEffect(()=>{motion.current?.sync()})
  return renderSegmented(p,root,<span key="__seg-plate" ref={plate} className="ui-seg-plate" aria-hidden="true" />)
}
export function Segmented<V extends string | boolean>(p:SegmentedProps<V>):JSX.Element {
  return p.selectionMotion?<MovingSegmented {...p}/>:renderSegmented(p)
}
