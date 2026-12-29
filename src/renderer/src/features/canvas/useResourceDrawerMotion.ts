import {useLayoutEffect,useRef,useState,type RefObject} from 'react'
export interface DrawerBox{x:number;y:number;width:number;height:number}
const clamp=(v:number):number=>Math.max(0,Math.min(1,v))
const valid=(r:DrawerBox):boolean=>Object.values(r).every(Number.isFinite)&&r.width>0&&r.height>0
export const drawerOffsets=():number[]=>{const out=Array.from({length:65},(_,i)=>i/64);for(const t of[.1,.3,.5,.8])out[Math.round(t*64)]=t;return out}
function ease(t:number):number{
  if(t<=0||t>=1)return t
  const cubic=(u:number,a:number,b:number):number=>3*(1-u)*(1-u)*u*a+3*(1-u)*u*u*b+u*u*u
  let lo=0,hi=1;for(let i=0;i<22;i++){const mid=(lo+hi)/2;if(cubic(mid,.32,0)<t)lo=mid;else hi=mid}
  return cubic((lo+hi)/2,.72,1)
}
export function drawerFrames(a:DrawerBox,b:DrawerBox,opening:boolean):DrawerBox[]{return drawerOffsets().map(t=>{const k=ease(clamp((t-(opening?.1:.3))/(.8-(opening?.1:.3))));return{x:a.x+(b.x-a.x)*k,y:a.y+(b.y-a.y)*k,width:a.width+(b.width-a.width)*k,height:a.height+(b.height-a.height)*k}})}
export function drawerTransform(r:DrawerBox,to:DrawerBox):string{return `translate(${r.x-to.x}px,${r.y-to.y}px) scale(${r.width/to.width},${r.height/to.height})`}
export function drawerClip(r:DrawerBox,p:DrawerBox,radius:number):string{return `inset(${Math.max(0,r.y-p.y)}px ${Math.max(0,p.x+p.width-r.x-r.width)}px ${Math.max(0,p.y+p.height-r.y-r.height)}px ${Math.max(0,r.x-p.x)}px round ${radius}px)`}
export function drawerDuration(keyboard:boolean,reduced:boolean):number{return reduced?150:keyboard?180:300}
export function drawerMode(from:DrawerBox|null,to:DrawerBox,reduced:boolean,force=false):'snap'|'fade'|'move'{if(force||!from||!valid(from)||!valid(to)||(['x','y','width','height']as const).every(k=>Math.abs(from[k]-to[k])<.05))return'snap';return reduced?'fade':'move'}

interface Ports{
  surface:HTMLSpanElement|null;anchor:RefObject<HTMLButtonElement>;edge:RefObject<HTMLDivElement>
  panel:RefObject<HTMLElement>;word:RefObject<HTMLSpanElement>
}
interface Input{keyboard:boolean;returnFocus:boolean}
interface Material{backgroundColor:string;borderColor:string;boxShadow:string;backdropFilter:string;radius:[number,number]}
const view=(el:Element):DrawerBox=>{const r=el.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}}
function material(el:HTMLElement):Material{
  const s=getComputedStyle(el,'::before'),v=s.borderTopLeftRadius.match(/[\d.]+/g)?.map(Number)??[0]
  return{backgroundColor:s.backgroundColor,borderColor:s.borderTopColor,boxShadow:s.boxShadow,backdropFilter:s.backdropFilter,radius:[v[0],v[1]??v[0]]}
}
function visual(el:HTMLElement):DrawerBox{
  const r=view(el),m=new DOMMatrixReadOnly(getComputedStyle(el,'::before').transform),w=el.offsetWidth||r.width,h=el.offsetHeight||r.height
  return{x:r.x+m.e*r.width/w,y:r.y+m.f*r.height/h,width:r.width*m.a,height:r.height*m.d}
}
function alpha(el:HTMLElement,stop:HTMLElement):number{let a=1;for(let e:HTMLElement|null=el;e&&e!==stop;e=e.parentElement)a*=Number(getComputedStyle(e).opacity);return a}
function controller(p:Ports,current:()=>{open:boolean;isToggle:(e:KeyboardEvent)=>boolean}):{sync(force?:boolean):void;prepare(k:boolean,back?:boolean):void;dispose():void}{
  const surface=p.surface!,anchor=p.anchor.current!,edge=p.edge.current!,panel=p.panel.current!,word=p.word.current!,body=panel.querySelector<HTMLElement>('.cd-scroll')!
  const parent=panel.parentElement!,win=panel.ownerDocument.defaultView!,reduce=win.matchMedia('(prefers-reduced-motion: reduce)')
  let dead=false,previous:boolean|null=null,flights:Animation[]=[],generation=0,input:Input|null=null,layout='',label=''
  const oldBody=body.style.cssText,oldAnchor=anchor.style.cssText,oldPanel=panel.style.cssText,oldInert=panel.inert
  const glassBlur=():string=>getComputedStyle(panel).getPropertyValue('--blur').trim()||'none'
  const groups=():HTMLElement[]=>Array.from(body.querySelectorAll<HTMLElement>(':scope > .cd-section'))
  const signature=():string=>JSON.stringify([view(panel),view(anchor),document.documentElement.lang,word.textContent])
  const prepare=(keyboard:boolean,returnFocus=true):void=>{input={keyboard,returnFocus}}
  const cancel=():void=>{generation++;for(const a of flights)a.cancel();flights=[];edge.removeAttribute('data-cd-moving');panel.removeAttribute('data-cd-moving')}
  const source=():{box:DrawerBox;wordBox:DrawerBox;mat:Material;opacity:number;font:Record<string,string>;scale:[number,number]}=>{
    surface.style.cssText='';surface.removeAttribute('data-cd-floating');surface.removeAttribute('data-cd-full');word.style.cssText=''
    anchor.style.cssText=oldAnchor;anchor.append(surface)
    const box=view(surface),wordBox=view(word),r=view(anchor),cs=getComputedStyle(surface)
    const font:Record<string,string>={};for(const k of['fontFamily','fontSize','fontWeight','lineHeight','letterSpacing','writingMode','textOrientation','color']as const)font[k]=cs[k]
    return{box,wordBox,mat:material(surface),opacity:alpha(surface,parent),font,scale:[box.width/(r.width||box.width),box.height/(r.height||box.height)]}
  }
  const place=(box:DrawerBox,s:ReturnType<typeof source>,full:boolean):{box:DrawerBox;word:DrawerBox;panel:DrawerBox}=>{
    const r=view(anchor);anchor.style.width=r.width+'px';anchor.style.height=r.height+'px'
    surface.toggleAttribute('data-cd-full',full);surface.setAttribute('data-cd-floating','');panel.insertBefore(surface,body)
    for(const[k,v]of Object.entries(s.font))surface.style.setProperty(k.replace(/[A-Z]/g,x=>'-'+x.toLowerCase()),v)
    const root=surface.offsetParent as HTMLElement??parent,pr=view(root),cs=getComputedStyle(root),sx=pr.width/(parseFloat(cs.width)||pr.width||1),sy=pr.height/(parseFloat(cs.height)||pr.height||1)
    const local=(r:DrawerBox):DrawerBox=>({x:(r.x-pr.x)/sx-root.clientLeft+root.scrollLeft,y:(r.y-pr.y)/sy-root.clientTop+root.scrollTop,width:r.width/sx,height:r.height/sy})
    const to=local(box),w=local(s.wordBox)
    Object.assign(surface.style,{left:to.x+'px',top:to.y+'px',width:to.width+'px',height:to.height+'px',opacity:'1',transform:'none'})
    Object.assign(word.style,{position:'absolute',left:(w.x-to.x-1)+'px',top:(w.y-to.y-1)+'px',width:w.width/s.scale[0]+'px',height:w.height/s.scale[1]+'px',transformOrigin:'0 0',transform:`scale(${s.scale[0]},${s.scale[1]})`})
    return{box:to,word:w,panel:local(view(panel))}
  }
  const finish=(open:boolean):void=>{
    cancel();panel.style.setProperty('--cd-panel-blur',open?glassBlur():'none');body.style.cssText=oldBody;panel.inert=!open;body.style.visibility=open?'visible':'hidden'
    if(open){surface.style.opacity='1';word.style.opacity='0'}else source()
    layout=signature();label=word.textContent??''
  }
  const animate=(el:Element,keyframes:Keyframe[],opts:KeyframeAnimationOptions,id:string,pseudo=false):Animation=>{
    const a=el.animate(keyframes,{...opts,id,...(pseudo?{pseudoElement:'::before'}:{})});flights.push(a);return a
  }
  const focusAfterToggle=(open:boolean,action:Input|null):void=>{
    if(open)(panel.querySelector<HTMLElement>('button:not(:disabled),input:not(:disabled),[tabindex="0"]'))?.focus({preventScroll:true})
    else if(action?.returnFocus)anchor.focus({preventScroll:true})
  }
  const sync=(force=false):void=>{
    if(dead||!panel.isConnected||!anchor.isConnected)return
    const open=current().open
    if(previous===open&&!force&&label===(word.textContent??''))return
    if(previous===open&&!force)force=true
    const known=previous!==null,from=surface.isConnected?visual(surface):null,fromMat=surface.isConnected?material(surface):null,fromOpacity=surface.isConnected?alpha(surface,parent):1
    if(fromMat){
      const r=view(surface),m=new DOMMatrixReadOnly(getComputedStyle(surface,'::before').transform)
      fromMat.radius=[fromMat.radius[0]*m.a*r.width/(surface.offsetWidth||r.width),fromMat.radius[1]*m.d*r.height/(surface.offsetHeight||r.height)]
    }
    const fromBackdrop=getComputedStyle(panel).backdropFilter
    const wordOpacity=surface.isConnected?Number(getComputedStyle(word).opacity):1,visible=body.style.visibility!=='hidden'
    const oldGroups=groups().map(g=>visible?Number(getComputedStyle(g).opacity):0)
    const action=input;input=null;previous=open;cancel();panel.setAttribute('data-cd-ready','')
    const s=source(),to=open?view(panel):s.box
    const supported=typeof KeyframeEffect!=='undefined'&&'pseudoElement'in KeyframeEffect.prototype
    let mode=drawerMode(from,to,reduce.matches,force||!known||!supported||!valid(to))
    if(mode==='snap'&&known&&!force&&supported&&valid(to))mode='fade'
    if(mode==='snap'){
      if(open)place(to,s,true)
      finish(open)
      if(known&&!force)focusAfterToggle(open,action)
      return
    }
    const end=place(to,s,open),endMat=material(surface),endOpacity=open?1:s.opacity
    const targetBackdrop=open?glassBlur():'none';panel.style.setProperty('--cd-panel-blur',targetBackdrop)
    // All measured geometry is viewport based. Convert to the actor's CSS coordinates once.
    const actor=view(surface),sx=actor.width/end.box.width,sy=actor.height/end.box.height
    const local=(r:DrawerBox):DrawerBox=>({x:end.box.x+(r.x-actor.x)/sx,y:end.box.y+(r.y-actor.y)/sy,width:r.width/sx,height:r.height/sy})
    const a=local(from!),frames=mode==='move'?drawerFrames(a,end.box,open):[end.box,end.box],offsets=mode==='move'?drawerOffsets():[0,1]
    const duration=drawerDuration(action?.keyboard??false,reduce.matches),prefix=open?.1:.3,opts={duration,easing:'linear',fill:'none' as FillMode}
    const opaque=getComputedStyle(panel).getPropertyValue('--bg').trim(),fromRadius=fromMat?[fromMat.radius[0]/sx,fromMat.radius[1]/sy]:s.mat.radius
    edge.setAttribute('data-cd-moving','');panel.setAttribute('data-cd-moving','');body.style.visibility='visible';panel.inert=!open
    // The host/text stay untransformed; only this one permanent pseudo background moves.
    if(mode==='move')animate(surface,frames.map((r,i)=>{
      const k=ease(clamp((offsets[i]-prefix)/(.8-prefix))),rx=fromRadius[0]+(endMat.radius[0]-fromRadius[0])*k,ry=fromRadius[1]+(endMat.radius[1]-fromRadius[1])*k
      return{offset:offsets[i],transform:drawerTransform(r,end.box),borderRadius:`${rx/(r.width/end.box.width)}px / ${ry/(r.height/end.box.height)}px`}
    }),opts,'resource-drawer-geometry',true)
    const mat=(m:Material):Keyframe=>({backgroundColor:m.backgroundColor,borderColor:m.borderColor,boxShadow:m.boxShadow,backdropFilter:m.backdropFilter})
    const solid={...endMat,backgroundColor:opaque,backdropFilter:'none'}
    animate(surface,mode==='move'?[{offset:0,...mat(fromMat!)},{offset:prefix,...mat(solid)},{offset:.8,...mat(solid)},{offset:1,...mat(endMat)}]:reduce.matches?[{opacity:0},{opacity:1}]:[mat(fromMat!),mat(endMat)],opts,'resource-drawer-material',true)
    const lifetime=animate(surface,mode==='move'?[{offset:0,opacity:fromOpacity},{offset:prefix,opacity:1},{offset:.8,opacity:1},{offset:1,opacity:endOpacity}]:[{opacity:reduce.matches?0:fromOpacity},{opacity:endOpacity}],opts,'resource-drawer-opacity')
    // Blur belongs to the original content layer. During actual geometry movement it is clear;
    // the opaque same actor covers the full panel while blur is transferred at either end.
    if(!reduce.matches)animate(panel,mode==='move'?[{offset:0,backdropFilter:fromBackdrop},{offset:prefix,backdropFilter:'none'},{offset:.8,backdropFilter:'none'},{offset:1,backdropFilter:targetBackdrop}]:[{backdropFilter:fromBackdrop},{backdropFilter:targetBackdrop}],opts,'resource-drawer-backdrop')
    if(mode==='move'){
      animate(body,frames.map((r,i)=>({offset:offsets[i],clipPath:drawerClip(r,end.panel,Math.min(20,endMat.radius[0]))})),opts,'resource-drawer-clip')
    }
    if(!reduce.matches)animate(word,open?[{offset:0,opacity:wordOpacity},{offset:.3,opacity:0},{offset:1,opacity:0}]:[{offset:0,opacity:wordOpacity},{offset:.5,opacity:wordOpacity},{offset:1,opacity:1}],opts,'resource-drawer-label')
    else word.style.opacity=open?'0':'1'
    for(const[g,i]of groups().map((g,i)=>[g,i]as const)){
      const start=Math.min(.5+i*25/duration,.85)
      animate(g,open?(mode==='move'?[{offset:0,opacity:oldGroups[i]??0},{offset:start,opacity:oldGroups[i]??0},{offset:1,opacity:1}]:[{opacity:reduce.matches?0:oldGroups[i]??0},{opacity:1}]):[{offset:0,opacity:oldGroups[i]??1},{offset:mode==='move'?.3:1,opacity:0},{offset:1,opacity:0}],opts,'resource-drawer-content-'+i)
    }
    focusAfterToggle(open,action)
    const own=generation;layout=signature();label=word.textContent??''
    void lifetime.finished.then(()=>{if(!dead&&generation===own)finish(open)},()=>{})
  }
  const snap=():void=>{input=null;sync(true)}
  const size=new ResizeObserver(()=>{if(!dead&&layout&&signature()!==layout)snap()});size.observe(panel);size.observe(anchor)
  const theme=new MutationObserver(snap);theme.observe(document.documentElement,{attributes:true,attributeFilter:['lang','data-theme','class','style']})
  const scroll=(e:Event):void=>{if(e.target instanceof Node&&e.target.contains(panel))snap()}
  const key=(e:KeyboardEvent):void=>{if(current().isToggle(e))prepare(true,true)}
  win.addEventListener('keydown',key,true);win.addEventListener('resize',snap);win.addEventListener('scroll',scroll,true);reduce.addEventListener('change',snap)
  return{sync,prepare,dispose:()=>{
    if(dead)return;dead=true;cancel();size.disconnect();theme.disconnect();win.removeEventListener('keydown',key,true);win.removeEventListener('resize',snap);win.removeEventListener('scroll',scroll,true);reduce.removeEventListener('change',snap)
    panel.removeAttribute('data-cd-ready');panel.style.cssText=oldPanel;panel.inert=oldInert;body.style.cssText=oldBody;anchor.style.cssText=oldAnchor;surface.remove();surface.style.cssText='';word.style.cssText=''
  }}
}

/** One detached host may be created during render; listeners and DOM attachment only after commit. */
export function useResourceDrawerMotion(open:boolean,hidden:boolean,isToggle:(e:KeyboardEvent)=>boolean):Ports&{prepare(k:boolean,returnFocus?:boolean):void}{
  const[surface]=useState<HTMLSpanElement|null>(()=>{if(typeof document==='undefined')return null;const el=document.createElement('span');el.className='cd-edge-label';el.setAttribute('data-cd-surface','');el.setAttribute('aria-hidden','true');return el})
  const anchor=useRef<HTMLButtonElement>(null),edge=useRef<HTMLDivElement>(null),panel=useRef<HTMLElement>(null),word=useRef<HTMLSpanElement>(null)
  const state=useRef({open,isToggle});state.current={open,isToggle}
  const motion=useRef<ReturnType<typeof controller>|null>(null)
  useLayoutEffect(()=>{
    if(hidden||!surface||!anchor.current||!edge.current||!panel.current||!word.current)return
    const own=controller({surface,anchor,edge,panel,word},()=>state.current);motion.current=own;own.sync(true)
    return()=>{own.dispose();if(motion.current===own)motion.current=null}
  },[hidden,surface])
  useLayoutEffect(()=>{motion.current?.sync()})
  return{surface,anchor,edge,panel,word,prepare:(k,back=true)=>motion.current?.prepare(k,back)}
}
