import {useLayoutEffect,useMemo,useRef,useState,type MouseEvent as ReactMouseEvent} from 'react'
import {useStore} from '../../store'
import {useCanvasWheelPassthrough} from '../canvas/wheelPassthrough'
import {VectorCloseHost} from './VectorCloseHost'
import {VectorNode} from './VectorNode'
import {slotPlacement,vectorSurfaces,type SlotPlacement} from './surfaceModel.ts'
import './vectorNode.css'

const sourceSlot=(id:string)=>document.querySelector<HTMLElement>('[data-vector-slot="'+CSS.escape(id)+'"]')
// 悬停标记打在画布节点自己身上，不打在槽上再让样式用 :has() 往里找：那样 AI 每吐一段字，每个节点都要把整段对话翻一遍（canvasHasAnchor.test.mjs 拦着）。
// 记住打在了谁身上：离开时槽可能已经换掉，照样要摘干净
let hovered:{id:string;node:Element}|null=null
function relayHover(id:string,hover:boolean){
  if(!hover&&hovered?.id!==id)return
  hovered?.node.removeAttribute('data-vector-hover')
  const node=hover?sourceSlot(id)?.closest('.cfile-node'):null
  node?.setAttribute('data-vector-hover','')
  hovered=node?{id,node}:null
}
function relayResize(id:string,event:ReactMouseEvent){
  if(event.button!==0)return
  event.preventDefault();event.stopPropagation()
  // Reuse the original Chrome/store/drag action, including its webview drag fence.
  const original=sourceSlot(id)?.closest('.cfile-node')?.querySelector('.cfile-rz')
  original?.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,view:window,button:event.button,buttons:event.buttons,clientX:event.clientX,clientY:event.clientY,shiftKey:event.shiftKey,altKey:event.altKey,metaKey:event.metaKey,ctrlKey:event.ctrlKey}))
}

type Measured={placement?:SlotPlacement;visible:boolean}
const equal=(a:Measured|undefined,b:Measured)=>a?.visible===b.visible&&JSON.stringify(a?.placement)===JSON.stringify(b.placement)

/** The canvas owns an empty slot, not the editor/guest lifetime. */
export function VectorNodeSlot({nodeId}:{nodeId:string}) {
  return <div className="vector-node-slot" data-vector-slot={nodeId} aria-hidden="true" />
}

/** One stable parent/key per project + node. Hiding, culling and moving a slot never remove its guest. */
export function VectorSurfaceHost() {
  const frames=useStore(s=>s.canvas.frames),projects=useStore(s=>s.projects),view=useStore(s=>s.viewMode)
  const contexts=useMemo(()=>vectorSurfaces(frames,projects),[frames,projects])
  const layer=useRef<HTMLDivElement>(null)
  // 这一层不在画板视口里，滚轮传不回去：画板滑着时编辑面板垫到指针底下，画板当场停住（2026-12-21）。画板停着时滚轮照旧归编辑器，
  // 横着滑也归它（下面的 data-wheel-x）
  useCanvasWheelPassthrough(layer,view==='canvas'&&contexts.length>0,()=>true)
  const [positions,setPositions]=useState<Record<string,Measured>>({})
  useLayoutEffect(()=>{
    const root=layer.current
    if(!root||!contexts.length)return
    let live=true,frame=0
    const observed=new Set<Element>()
    const schedule=()=>{if(live&&!frame)frame=requestAnimationFrame(measure)}
    const resize=new ResizeObserver(schedule)
    const measure=()=>{
      frame=0
      if(!live)return
      const origin=root.getBoundingClientRect(),next:Record<string,Measured>={}
      let animating=false
      for(const ctx of contexts){
        const slot=document.querySelector<HTMLElement>('[data-vector-slot="'+CSS.escape(ctx.nodeId)+'"]')
        let placement:SlotPlacement|null=null
        if(slot){
          if(!observed.has(slot)){observed.add(slot);resize.observe(slot)}
          const box=slot.getBoundingClientRect(),style=getComputedStyle(slot)
          const shown=view==='canvas'&&slot.isConnected&&style.visibility!=='hidden'&&slot.getClientRects().length>0&&box.right>origin.left&&box.left<origin.right&&box.bottom>origin.top&&box.top<origin.bottom
          placement=slotPlacement(box,origin,parseFloat(style.width)||slot.offsetWidth,parseFloat(style.height)||slot.offsetHeight,shown)
          // Follow finite FLIP/born/maximize transforms without an idle polling loop.
          for(let at:HTMLElement|null=slot;at&&at!==document.body;at=at.parentElement){
            if(at.getAnimations().some(a=>a.playState==='running'&&a.effect?.getTiming().iterations!==Infinity))animating=true
          }
        }
        next[ctx.key]={placement:placement??undefined,visible:!!placement}
      }
      for(const item of observed)if(!item.isConnected){resize.unobserve(item);observed.delete(item)}
      setPositions(old=>{
        let changed=Object.keys(old).length!==contexts.length
        const result:Record<string,Measured>={}
        for(const ctx of contexts){
          const row=next[ctx.key]
          // Keep the last real CSS size while hidden: no zero-size guest/reflow storm.
          result[ctx.key]=row.visible?row:{visible:false,placement:old[ctx.key]?.placement}
          if(!equal(old[ctx.key],result[ctx.key]))changed=true
        }
        return changed?result:old
      })
      if(animating)schedule()
    }
    const mutation=new MutationObserver(rows=>{if(rows.some(r=>!root.contains(r.target)))schedule()})
    mutation.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['style','class','hidden']})
    resize.observe(root)
    window.addEventListener('resize',schedule)
    document.addEventListener('scroll',schedule,true)
    document.addEventListener('transitionrun',schedule,true)
    document.addEventListener('animationstart',schedule,true)
    measure()
    return()=>{live=false;cancelAnimationFrame(frame);resize.disconnect();mutation.disconnect();window.removeEventListener('resize',schedule);document.removeEventListener('scroll',schedule,true);document.removeEventListener('transitionrun',schedule,true);document.removeEventListener('animationstart',schedule,true)}
  },[contexts,view])
  return <><VectorCloseHost /><div className="vector-surface-layer" data-wheel-x ref={layer}>
    {contexts.map(ctx=>{
      const {key,...nodeContext}=ctx
      const row=positions[key],r=row?.placement,visible=!!row?.visible
      return <div key={ctx.key} className="vector-surface-entry cfile-body" data-vector-surface={ctx.nodeId}
        onPointerEnter={()=>relayHover(ctx.nodeId,true)} onPointerLeave={()=>relayHover(ctx.nodeId,false)}
        ref={el=>{if(el)el.inert=!visible}}
        style={{width:r?.width??1,height:r?.height??1,transform:r?`translate(${r.x}px,${r.y}px) scale(${r.scaleX},${r.scaleY})`:undefined,visibility:visible?'visible':'hidden',pointerEvents:visible?'auto':'none'}}>
        <VectorNode {...nodeContext} />
        <div className="cfile-rz" data-vector-resize aria-hidden="true" style={{right:-1,bottom:-1}} onMouseDown={event=>relayResize(ctx.nodeId,event)} />
      </div>
    })}
  </div></>
}
