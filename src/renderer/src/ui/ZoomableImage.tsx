import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type MouseEvent } from 'react'
import { clampPan, clampScale, fitScale, STEP, wheelFactor, zoomAt, type ZoomView } from './imageZoom'
import type { ImageContinuity } from './imageContinuity'

export interface ZoomLabels { zoomIn: string; zoomOut: string; fit: string; actual: string }
// 文案由调用方传入已翻译的；中文默认值只给单测用（单测的 vm 里 import 不了 i18n）。
/** 调用方用自己的翻译函数取四个按钮的文案（这里不 import i18n，单测的 vm 里加载不了） */
export function zoomLabelsFrom(tr: (key: 'viewer.zoomIn' | 'viewer.zoomOut' | 'viewer.zoomFit' | 'viewer.zoomActual') => string): ZoomLabels {
  return { zoomIn: tr('viewer.zoomIn'), zoomOut: tr('viewer.zoomOut'), fit: tr('viewer.zoomFit'), actual: tr('viewer.zoomActual') }
}
export const DEFAULT_ZOOM_LABELS: ZoomLabels = { zoomIn: '放大', zoomOut: '缩小', fit: '适应窗口', actual: '原始大小' } // i18n-allow: 测试用默认值

/**
 * 放大查看的舞台：铺满弹窗，图片按原图像素排版、用 transform 缩放（不加 will-change ——
 * 那会让 Chromium 按 1 倍栅格化再拉伸，放大后反而糊）。
 * 打开时适应窗口居中；滚轮 / 触控板捏合以光标为中心缩放，放大后可拖动，双击在「适应窗口」和「1:1」之间切换。
 * 点舞台空白处 = 点遮罩，交给 onBackdrop（拖动结束的那次 click 不算）。
 */
export function ZoomableImage({ src, alt, labels = DEFAULT_ZOOM_LABELS, surface, onError, onBackdrop }: { src: string; alt: string; labels?: ZoomLabels; surface?:ImageContinuity; onError?: () => void; onBackdrop: () => void }): JSX.Element {
  const stage = useRef<HTMLDivElement>(null)
  const [nat, setNat] = useState<[number, number] | null>(null)
  const [box, setBox] = useState<[number, number]>([window.innerWidth, window.innerHeight])
  // null = 适应窗口：窗口尺寸变了跟着重新适应，不保留一个过期的比例
  const [view, setView] = useState<ZoomView | null>(null)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ id: number; sx: number; sy: number; vs:number; vx: number; vy: number; moved: boolean } | null>(null)
  const justDragged = useRef(false)

  const fit = nat ? fitScale(nat[0], nat[1], box[0], box[1]) : 1
  const v: ZoomView = view ?? { s: fit, x: 0, y: 0 }
  const live = useRef({ v, fit, nat, box }); live.current = { v, fit, nat, box }

  /** 改到 next 倍，(px, py) 是相对舞台中心的锚点 */
  const resetView=():void=>{
    if(surface&&live.current.nat){
      const retarget=surface.phase==='opening'&&!matchMedia('(prefers-reduced-motion: reduce)').matches
      if(!retarget)surface.settle()
      surface.paint({s:live.current.fit,x:0,y:0},live.current.nat,retarget)
    }
    setView(null)
  }
  const scaleTo = (next: number, px = 0, py = 0, relative=false): void => {
    const { v: stored, fit: f, nat: n, box: b } = live.current
    if (!n) return
    const retarget=surface?.phase==='opening'&&!matchMedia('(prefers-reduced-motion: reduce)').matches
    const cur=surface?.takeView()??stored
    const s = clampScale(relative?cur.s*next:next, f)
    if (Math.abs(s - f) < 1e-3) {
      if(retarget){surface?.paint({s:f,x:0,y:0},n,true);setView(null)}
      else resetView()
      return
    }
    // 不比适应窗口大时没什么可拖的，固定居中
    const target=s < f ? { s, x: 0, y: 0 } : clampPan(zoomAt(cur, s, px, py), n[0], n[1], b[0], b[1])
    if(retarget)surface?.paint(target,n,true)
    setView(target)
  }
  const fromCenter = (cx: number, cy: number): [number, number] => {
    const r = stage.current!.getBoundingClientRect()
    return [cx - r.left - r.width / 2, cy - r.top - r.height / 2]
  }
  const down=(e:PointerEvent<HTMLElement>):void=>{
    if(e.button!==0||!zoomed)return
    const cur=surface?.takeView()??v
    drag.current={id:e.pointerId,sx:e.clientX,sy:e.clientY,vs:cur.s,vx:cur.x,vy:cur.y,moved:false}
    // A portal image's no-drag click must remain on that image. Capturing on
    // pointerdown retargets click to the stage and mistakes a double-click for
    // a backdrop dismissal. Capture only once an opt-in drag really starts.
    if(!surface)stage.current!.setPointerCapture(e.pointerId)
  }
  const move=(e:PointerEvent<HTMLElement>):void=>{
    const d=drag.current
    if(!d||d.id!==e.pointerId||!nat)return
    const dx=e.clientX-d.sx,dy=e.clientY-d.sy
    if(!d.moved&&Math.hypot(dx,dy)<3)return
    if(!d.moved){d.moved=true;if(surface)stage.current!.setPointerCapture(e.pointerId);setDragging(true)}
    setView(clampPan({s:d.vs,x:d.vx+dx,y:d.vy+dy},nat[0],nat[1],box[0],box[1]))
  }
  const up=(e:PointerEvent<HTMLElement>):void=>{
    const d=drag.current;if(!d||d.id!==e.pointerId)return
    justDragged.current=d.moved;drag.current=null;setDragging(false)
  }
  const double=(e:MouseEvent<HTMLElement>):void=>{
    if(!nat)return
    if(zoomed||fit>=1){resetView();return}
    const [px,py]=fromCenter(e.clientX,e.clientY);scaleTo(1,px,py)
  }
  if(surface)surface.events={down,move,up,double}
  useLayoutEffect(()=>{
    if(!surface||!stage.current)return
    surface.attach(stage.current,setNat,alt)
    return()=>surface.detach()
  },[surface])
  useLayoutEffect(()=>{if(surface&&nat)surface.paint(v,nat)},[surface,nat,v.s,v.x,v.y])
  useEffect(()=>{surface?.original(src,onError)},[surface,src])

  useEffect(() => {
    const el = stage.current
    if (!el) return
    // Child effects run before ImagePopup.showModal(). A closed dialog measures
    // 0×0: its FIRST observation is an initial measurement, never a user resize.
    let previous:[number,number]|null=null
    const ro = new ResizeObserver(() => {
      const next:[number,number]=[el.clientWidth,el.clientHeight]
      if(previous&&(next[0]!==previous[0]||next[1]!==previous[1]))surface?.settle()
      previous=next;setBox(next)
    })
    ro.observe(el)
    // 原生监听才能 preventDefault：React 的 onWheel 是 passive，捏合会被当成页面缩放
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();e.stopPropagation()
      const [px, py] = fromCenter(e.clientX, e.clientY)
      scaleTo(wheelFactor(e.deltaY, e.ctrlKey), px, py,true)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    surface?.host.addEventListener('wheel',onWheel,{passive:false})
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.altKey) return
      if (e.key === '+' || e.key === '=') scaleTo(STEP,0,0,true)
      else if (e.key === '-' || e.key === '_') scaleTo(1/STEP,0,0,true)
      else if (e.key === '0') resetView()
      else return
      e.preventDefault()
    }
    // 挂在弹窗上而不是 document：ImagePopup 拦住了键盘事件往外冒泡（别让画布收到），到不了 document
    const keyTarget: HTMLElement = el.closest('dialog') ?? el
    keyTarget.addEventListener('keydown', onKey)
    return () => { ro.disconnect(); el.removeEventListener('wheel', onWheel);surface?.host.removeEventListener('wheel',onWheel); keyTarget.removeEventListener('keydown', onKey) }
  }, [])

  const zoomed = !!nat && v.s > fit + 1e-3
  return <>
    <div ref={stage} className={`izoom-stage${zoomed ? ' zoomed' : ''}${dragging ? ' dragging' : ''}`}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={double}
      onClick={e => {
        if (justDragged.current) { justDragged.current = false; return }
        if (e.target === e.currentTarget) onBackdrop()
      }}>
      {!surface&&<img src={src} alt={alt} draggable={false} className={nat ? '' : 'loading'}
        onLoad={e => setNat([e.currentTarget.naturalWidth, e.currentTarget.naturalHeight])} onError={onError}
        style={nat ? { width: nat[0], height: nat[1], transform: `translate(-50%, -50%) translate(${v.x}px, ${v.y}px) scale(${v.s})` } : undefined} />}
    </div>
    <div className="izoom-bar" role="toolbar" aria-label={labels.fit}>
      <button type="button" data-zoom="out" aria-label={labels.zoomOut} data-tip={labels.zoomOut} disabled={!nat} onClick={() => scaleTo(1/STEP,0,0,true)}>−</button>
      <button type="button" data-zoom="fit" className="izoom-pct" aria-label={labels.fit} data-tip={labels.fit} disabled={!nat} onClick={resetView}>{Math.round(v.s * 100)}%</button>
      <button type="button" data-zoom="in" aria-label={labels.zoomIn} data-tip={labels.zoomIn} disabled={!nat} onClick={() => scaleTo(STEP,0,0,true)}>+</button>
      <button type="button" data-zoom="actual" aria-label={labels.actual} data-tip={labels.actual} disabled={!nat} onClick={() => scaleTo(1)}>1:1</button>
    </div>
  </>
}
