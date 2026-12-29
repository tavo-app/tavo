import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { fitScale, type ZoomView } from './imageZoom.ts'

export interface ImageRect { left:number; top:number; width:number; height:number }
// One input-only listener pair per renderer, not one per thumbnail. No pixels or
// DOM owners in this tracker. Native :hover updates a frame after modal removal;
// hit-testing the last real pointer gives the exact prospective resting state.
let pointer:{x:number;y:number}|null=null,pointerOwners=0
const rememberPointer=(e:PointerEvent):void=>{if(e.pointerType!=='touch')pointer={x:e.clientX,y:e.clientY}}
function leasePointer():()=>void {
  if(pointerOwners++===0){window.addEventListener('pointermove',rememberPointer,true);window.addEventListener('pointerdown',rememberPointer,true)}
  let released=false
  return()=>{if(released)return;released=true;if(--pointerOwners===0){window.removeEventListener('pointermove',rememberPointer,true);window.removeEventListener('pointerdown',rememberPointer,true);pointer=null}}
}
const valid=(r:ImageRect):boolean=>[r.left,r.top,r.width,r.height].every(Number.isFinite)&&r.width>=2&&r.height>=2
export function containRect(box:ImageRect,nw:number,nh:number):ImageRect|null {
  if(!valid(box)||!Number.isFinite(nw)||!Number.isFinite(nh)||nw<=0||nh<=0)return null
  const s=Math.min(box.width/nw,box.height/nh),width=nw*s,height=nh*s
  return {left:box.left+(box.width-width)/2,top:box.top+(box.height-height)/2,width,height}
}
export function visibleRect(r:ImageRect,clip:ImageRect):boolean {
  return valid(r)&&valid(clip)&&r.left>=clip.left-1&&r.top>=clip.top-1&&r.left+r.width<=clip.left+clip.width+1&&r.top+r.height<=clip.top+clip.height+1
}
export function rectTransform(r:ImageRect,natural:[number,number],stage:ImageRect):string|null {
  if(!valid(r)||!valid(stage)||!natural.every(n=>Number.isFinite(n)&&n>0))return null
  return `translate(-50%, -50%) translate(${r.left+r.width/2-stage.left-stage.width/2}px, ${r.top+r.height/2-stage.top-stage.height/2}px) scale(${r.width/natural[0]}, ${r.height/natural[1]})`
}
export interface ImageCorners { x:number; y:number }
/** Visible corner after contain letterboxing meets the source's rounded clip.
 * A square icon inside a wider cell has square content corners, not cell radii. */
export function sourceImageCorners(content:ImageRect,box:ImageRect,radius:number):ImageCorners {
  if(!valid(content)||!valid(box)||!Number.isFinite(radius)||radius<=0)return {x:0,y:0}
  const dx=Math.max(0,content.left-box.left),dy=Math.max(0,content.top-box.top)
  const ax=Math.max(0,radius-dx),ay=Math.max(0,radius-dy)
  return {x:Math.max(0,radius-Math.sqrt(Math.max(0,radius*radius-ay*ay))-dx),y:Math.max(0,radius-Math.sqrt(Math.max(0,radius*radius-ax*ax))-dy)}
}
/** Precompute only once; native WAAPI handles frames. Radius is scale-corrected
 * in screen pixels, so a small thumbnail does not gain an oversized round-over.
 * All geometric position/size changes remain transform-only. */
export function morphImageFrames(from:ImageRect,to:ImageRect,natural:[number,number],stage:ImageRect,a:ImageCorners,b:ImageCorners):Keyframe[] {
  return Array.from({length:65},(_,i)=>{
    const p=i/64,lerp=(x:number,y:number):number=>x+(y-x)*p
    const r={left:lerp(from.left,to.left),top:lerp(from.top,to.top),width:lerp(from.width,to.width),height:lerp(from.height,to.height)}
    return {offset:p,transform:rectTransform(r,natural,stage)??'none',borderRadius:`${lerp(a.x,b.x)/(r.width/natural[0])}px / ${lerp(a.y,b.y)/(r.height/natural[1])}px`}
  })
}
export function imageMotionTiming(direction:'open'|'close',keyboard:boolean,reduced:boolean):{duration:number;easing:string;geometry:boolean} {
  return reduced?{duration:150,easing:'linear',geometry:false}:{duration:keyboard?220:direction==='open'?350:300,easing:'cubic-bezier(.32,.72,0,1)',geometry:true}
}
export interface ImageSurfaceEvents {
  down?:(e:ReactPointerEvent<HTMLElement>)=>void
  move?:(e:ReactPointerEvent<HTMLElement>)=>void
  up?:(e:ReactPointerEvent<HTMLElement>)=>void
  double?:(e:ReactMouseEvent<HTMLElement>)=>void
}
export interface ImageContinuity {
  readonly host:HTMLElement
  readonly phase:'thumbnail'|'opening'|'open'|'closing'|'disposed'
  readonly element:HTMLImageElement|null
  readonly available:boolean
  subscribe:(listener:()=>void)=>()=>void
  events:ImageSurfaceEvents
  bindImage:(el:HTMLImageElement|null)=>void
  source:(el:HTMLElement|null,src?:string,natural?:[number,number])=>void
  prepare:(keyboard:boolean)=>void
  attach:(stage:HTMLElement,notify:(natural:[number,number])=>void,alt:string)=>void
  paint:(view:ZoomView,natural:[number,number],retarget?:boolean)=>void
  original:(src:string|undefined,onError?:()=>void)=>void
  close:(dialog:HTMLDialogElement,keyboard:boolean)=>void
  detach:()=>void
  dispose:()=>void
  takeView:()=>ZoomView|null
  settle:()=>void
}

/** Owns only a non-React portal container. React always owns ONE img in this same
 * container; moving a React-owned node itself would break reconciliation.
 * No global registry, cloned pixels, IPC, offscreen cache, or persisted URLs. */
export function createImageContinuity():ImageContinuity {
  const host=document.createElement('span')
  const releasePointer=leasePointer()
  host.className='image-continuity-host'
  let image:HTMLImageElement|null=null,source:HTMLElement|null=null,stage:HTMLElement|null=null
  let thumbnail:string|undefined,thumbAlt='',natural:[number,number]=[0,0]
  let phase:ImageContinuity['phase']='thumbnail',keyboard=false,from:ImageRect|null=null,fromCorner:ImageCorners|null=null
  let normalRadius=0,lastBox:ImageRect|null=null
  let notify:((n:[number,number])=>void)|null=null,animation:Animation|null=null
  let exit:HTMLElement|null=null,exitFade:Animation|null=null,generation=0,opening=true
  let lastView:ZoomView={s:1,x:0,y:0}
  const listeners=new Set<()=>void>()
  const changed=():void=>{for(const listener of listeners)listener()}
  const motionQuery=matchMedia('(prefers-reduced-motion: reduce)')
  const reduced=():boolean=>motionQuery.matches
  const settle=():void=>api.settle()
  const hidden=():void=>{if(document.hidden)api.settle()}
  const viewport=():ImageRect=>({left:0,top:0,width:window.innerWidth,height:window.innerHeight})
  const live=():boolean=>phase==='opening'||phase==='open'
  const stop=():void=>{animation?.cancel();animation=null}
  const clearExit=():void=>{exitFade?.cancel();exitFade=null;exit?.remove();exit=null}
  const empty=():void=>{image?.removeAttribute('src');if(image)image.style.visibility='hidden'}
  const paintedCorner=(r:ImageRect):ImageCorners=>{
    if(!image)return {x:0,y:0}
    const css=getComputedStyle(image),parts=(css.borderTopLeftRadius||css.borderRadius||'0').split(/[\s/]+/).map(parseFloat)
    return {x:(parts[0]||0)*r.width/(parseFloat(image.style.width)||natural[0]||1),y:(parts[1]??parts[0]??0)*r.height/(parseFloat(image.style.height)||natural[1]||1)}
  }
  const sourceCorner=(r:ImageRect):ImageCorners=>{
    if(!source)return {x:0,y:0}
    const box=source.getBoundingClientRect(),css=getComputedStyle(source)
    const radius=(parseFloat(css.borderTopLeftRadius||css.borderRadius)||0)*box.width/(parseFloat(css.width)||box.width)
    return sourceImageCorners(r,box,radius)
  }
  const restore=():void=>{
    stop();generation++;notify=null;stage=null;api.events={}
    if(phase==='disposed'){empty();host.remove();clearExit();return}
    phase='thumbnail';opening=true;fromCorner=null;lastBox=null
    if(image){image.removeAttribute('style');image.style.transition='none';delete image.dataset.imageMoving;image.removeAttribute('draggable');image.alt=thumbAlt;if(thumbnail)image.src=thumbnail;else empty()}
    if(source?.isConnected)source.appendChild(host);else{empty();host.remove()}
    // Flush the resting style with transitions disabled before re-enabling the
    // original hover transition. Never interpolate the old viewport transform
    // in the thumbnail's new coordinate system.
    if(image){image.getBoundingClientRect();image.style.transition=''}
    clearExit()
    changed()
  }
  const play=(frames:Keyframe[],duration:number,easing:string,done:()=>void):void=>{
    if(!image||typeof image.animate!=='function'||document.hidden){done();return}
    const a=image.animate(frames,{duration,easing,fill:'both'});animation=a
    const finish=():void=>{if(animation!==a)return;stop();done()}
    // The compositor's finished promise owns the visual handoff. Wall-clock
    // timers can run ahead of a busy renderer and would snap a live animation.
    a.finished.then(finish,()=>{})
  }
  const sourceBox=():ImageRect|null=>{
    if(!source?.isConnected||!thumbnail)return null
    const r=source.getBoundingClientRect(),clip=source.closest<HTMLElement>('.ac-messages')?.getBoundingClientRect()??viewport()
    if(!visibleRect(r,viewport())||!visibleRect(r,clip))return null
    const r0=containRect(r,natural[0],natural[1])
    // The existing thumbnail hover transform is retained, not flattened at handoff.
    const hit=pointer&&document.elementFromPoint?.(pointer.x,pointer.y)
    const hover=hit?source.contains(hit):source.matches(':hover')
    const scale=hover&&!reduced()?1.03:1
    return r0?{left:r0.left-r0.width*(scale-1)/2,top:r0.top-r0.height*(scale-1)/2,width:r0.width*scale,height:r0.height*scale}:null
  }
  const api:ImageContinuity={
    host,events:{},get phase(){return phase},get element(){return image},get available(){return !!image&&(live()||phase==='closing'||(phase==='thumbnail'&&!!image.getAttribute('src')&&image.complete&&image.naturalWidth>0))},
    subscribe(listener){listeners.add(listener);return()=>{listeners.delete(listener)}},
    bindImage(el){image=el;if(el){thumbAlt=el.alt;if(thumbnail){el.src=thumbnail;el.style.visibility=''}else empty()}},
    source(el,src,size){
      source=el;thumbnail=src
      if(phase==='thumbnail'&&!el)host.remove()
      if(size?.every(n=>Number.isFinite(n)&&n>0)&&!live())natural=size
      if(phase==='thumbnail'&&image){
        if(el&&host.parentNode!==el)el.appendChild(host)
        if(src){if(image.getAttribute('src')!==src)image.src=src;image.style.visibility=''}else empty()
      }
    },
    prepare(isKeyboard){
      keyboard=isKeyboard
      from=image&&(phase==='closing'||live())?image.getBoundingClientRect():image&&containRect(image.getBoundingClientRect(),image.naturalWidth,image.naturalHeight)
      fromCorner=from?(phase==='thumbnail'?sourceCorner(from):paintedCorner(from)):null
      if(image&&animation){const css=getComputedStyle(image);image.style.transform=css.transform;image.style.borderRadius=css.borderRadius;stop()}
      generation++;opening=true
    },
    attach(el,onNatural,alt){
      stage=el;notify=onNatural;phase='opening';opening=true
      if(image){
        if(!natural.every(n=>n>0))natural=[image.naturalWidth,image.naturalHeight]
        image.alt=alt;image.draggable=false;image.style.visibility='';image.style.transition='none'
      }
      el.appendChild(host);clearExit()
      const css=getComputedStyle(el)
      normalRadius=parseFloat(css.getPropertyValue?.('--radius-sm')|| (image?getComputedStyle(image).borderTopLeftRadius||getComputedStyle(image).borderRadius:'0'))||0
      if(natural.every(n=>n>0))notify(natural)
      changed()
    },
    paint(view,size,retarget=false){
      if(!image||!stage||!live()||!size.every(n=>Number.isFinite(n)&&n>0))return
      if(animation&&!retarget&&view.s===lastView.s&&view.x===lastView.x&&view.y===lastView.y&&size[0]===natural[0]&&size[1]===natural[1])return
      const box=stage.getBoundingClientRect()
      const current=animation||retarget?image.getBoundingClientRect():null
      const startBox=current??from,startCorner=current?paintedCorner(current):fromCorner
      const keepCorner=!opening&&!current&&view.s===lastView.s&&size[0]===natural[0]&&size[1]===natural[1]&&lastBox?.width===box.width&&lastBox?.height===box.height
      const radius=view.s>fitScale(size[0],size[1],box.width,box.height)+1e-3?0:normalRadius
      const targetRadius=keepCorner?getComputedStyle(image).borderRadius:`${radius}px`
      stop();natural=size;lastView=view;lastBox=box
      Object.assign(image.style,{position:'absolute',left:'50%',top:'50%',width:`${size[0]}px`,height:`${size[1]}px`,maxWidth:'none',maxHeight:'none',objectFit:'fill',transformOrigin:'center',transition:'none',visibility:''})
      const target=`translate(-50%, -50%) translate(${view.x}px, ${view.y}px) scale(${view.s})`
      image.style.transform=target
      image.style.borderRadius=targetRadius
      if(!opening&&!current)return
      const timing=imageMotionTiming('open',keyboard,reduced()),start=rectTransform(current??from??{left:0,top:0,width:0,height:0},size,box)
      opening=false;from=null;fromCorner=null
      phase='opening';changed()
      image.dataset.imageMoving=''
      const done=():void=>{if(image)delete image.dataset.imageMoving;if(live()){phase='open';changed()}}
      const endBox={left:box.left+box.width/2+view.x-size[0]*view.s/2,top:box.top+box.height/2+view.y-size[1]*view.s/2,width:size[0]*view.s,height:size[1]*view.s}
      if(timing.geometry&&start&&startBox)play(morphImageFrames(startBox,endBox,size,box,startCorner??{x:0,y:0},{x:radius*view.s,y:radius*view.s}),timing.duration,timing.easing,done)
      else play([{opacity:0},{opacity:1}],150,'linear',done)
    },
    original(src,onError){
      const own=++generation
      if(!src||!live())return
      // Decode off-DOM before replacing src of the SAME visible node. This is not
      // an animated copy; decode has no portal, focus, listener or persisted cache.
      const pending=new Image();pending.src=src
      void pending.decode().then(()=>{
        if(own!==generation||!live()||!image)return
        const current=animation?image.getBoundingClientRect():null
        if(current){const css=getComputedStyle(image);fromCorner=paintedCorner(current);image.style.transform=css.transform;image.style.borderRadius=css.borderRadius;stop();from=current;opening=true}
        image.src=src;natural=[pending.naturalWidth,pending.naturalHeight]
        notify?.(natural)
      },()=>{if(own===generation&&live())onError?.()})
    },
    close(dialog,isKeyboard){
      if(!image||!live())return
      const current=image.getBoundingClientRect(),corner=paintedCorner(current),box=viewport(),size=natural
      stop();generation++;notify=null;stage=null;api.events={};phase='closing'
      const backdrop=getComputedStyle(dialog,'::backdrop')
      exit=document.createElement('div');exit.className='image-continuity-exit izoom-stage';exit.setAttribute('aria-hidden','true');exit.setAttribute('inert','');exit.setAttribute('popover','manual')
      const scrim=document.createElement('div');scrim.className='image-continuity-scrim'
      scrim.style.backgroundColor=backdrop.backgroundColor;scrim.style.backdropFilter=backdrop.backdropFilter
      document.body.appendChild(exit);exit.appendChild(scrim);exit.appendChild(host)
      // A non-modal top-layer surface keeps the true image above the app, without
      // adding a global z-index or keeping the closed dialog's input trap alive.
      exit.showPopover?.()
      // While modal, the underlying button cannot be :hover. Measure its real
      // resting hover state only AFTER ending modality; otherwise return lands
      // 3% too small and jumps when the img re-enters the original button.
      dialog.close?.()
      const target=sourceBox()
      const start=rectTransform(current,size,box),end=target&&rectTransform(target,size,box)
      const targetCorner=target?sourceCorner(target):corner
      const morph=target?morphImageFrames(current,target,size,box,corner,targetCorner):null
      Object.assign(image.style,{position:'absolute',left:'50%',top:'50%',transform:start??image.style.transform})
      if(morph)image.style.borderRadius=morph.at(-1)!.borderRadius as string
      const timing=imageMotionTiming('close',isKeyboard,reduced())
      exitFade=scrim.animate([{opacity:1},{opacity:0}],{duration:timing.duration,easing:'linear',fill:'both'})
      image.dataset.imageMoving=''
      if(timing.geometry&&start&&end&&morph)play(morph,timing.duration,timing.easing,restore)
      else play([{opacity:1},{opacity:0}],150,'linear',restore)
      changed()
    },
    detach(){if(phase!=='closing'&&phase!=='disposed')restore()},
    dispose(){phase='disposed';restore();image=null;source=null;thumbnail=undefined;motionQuery.removeEventListener('change',settle);window.removeEventListener('resize',settle);document.removeEventListener('visibilitychange',hidden);releasePointer();changed();listeners.clear()},
    takeView(){
      if(!image||!stage||!live()||!natural.every(n=>n>0))return null
      if(!animation)return lastView
      const r=image.getBoundingClientRect(),b=stage.getBoundingClientRect()
      const radius=getComputedStyle(image).borderRadius
      const v={s:r.width/natural[0],x:r.left+r.width/2-b.left-b.width/2,y:r.top+r.height/2-b.top-b.height/2}
      stop();phase='open';opening=false;from=null;lastView=v
      image.style.transform=`translate(-50%, -50%) translate(${v.x}px, ${v.y}px) scale(${v.s})`
      image.style.borderRadius=radius
      delete image.dataset.imageMoving
      changed()
      return v
    },
    settle(){if(phase==='closing')restore();else{stop();opening=false;from=null;if(live())phase='open';if(image)delete image.dataset.imageMoving;changed()}}
  }
  motionQuery.addEventListener('change',settle)
  window.addEventListener('resize',settle)
  document.addEventListener('visibilitychange',hidden)
  return api
}
