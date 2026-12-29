import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { popupPosition, composerFrameOf } from './composerCandidates'
import { afterRoleWindowExit, roleWindowOrigin } from './roleWindowMotion'
import { useT } from '../../i18n.ts'
import { DUR_MED_MS } from '../../ui/motion/durations.ts'
import { ComposerPopoverContext } from './ComposerPopoverContext'
import { focusablesIn, menuNavTarget, wrapTab } from '../../ui/focusNav'
import { isImeComposing } from '../../ui/imeEnter'
import { PopExit } from '../../ui/PopExit'
import { popFrom } from '../../ui/popOriginModel.ts'

/** Tracks the canvas anchor only while visible; closing keeps one short exit transition. */
export function ComposerPopover({open, anchor, onClose, title, children, maxHeight, minWidth, note, variant = 'dialog', roleWindow = false, anchored = roleWindow}: {
 open:boolean; anchor:RefObject<HTMLButtonElement>; onClose:()=>void; title:string; children:ReactNode|(()=>ReactNode); maxHeight?:number
 /** 至少多宽。不给就是通用下限（对话框 420、菜单 200）；内容自己知道要多宽的（角色弹层的五列瓷片）才给 */
 minWidth?:number
 /** 标题行右边的一句小字（角色弹层的「当前：X」），排在关闭键前面。画在这里而不是让调用方自己传送进来：用 createPortal 的文件都算弹层 */
 note?:ReactNode
 variant?:'dialog'|'menu'; roleWindow?:boolean
 /** maxHeight 可以大过 420、但仍然贴着输入框（不给就顶到窗口上沿）。角色弹层默认就是 */
 anchored?:boolean
}):JSX.Element|null {
 const t=useT()
 const [present,setPresent]=useState(open), [active,setActive]=useState(false)
 const [position,setPosition]=useState<(NonNullable<ReturnType<typeof popupPosition>> & {transformOrigin?:string})|null>(null)
 const panel=useRef<HTMLDivElement>(null)
 const leading=useRef<HTMLDivElement>(null), actions=useRef<HTMLDivElement>(null)
 const [customTitle,setCustomTitle]=useState<string|null>(null)
 const focused=useRef(false)
 const close=useRef(onClose); close.current=onClose
 const slots=useMemo(()=>({leading,actions,setTitle:setCustomTitle,close:()=>close.current()}),[])
 useLayoutEffect(()=>{
  if(!roleWindow)return
  if(open){setPresent(true);return}
  if(!present)return
  const el=panel.current
  return afterRoleWindowExit(el&&!document.hidden?el.getAnimations():[],()=>setPresent(false))
 },[roleWindow,open,present])
 useEffect(()=>{
  if(roleWindow)return
  if(open){setPresent(true);const f=requestAnimationFrame(()=>setActive(true));return()=>cancelAnimationFrame(f)}
  setActive(false)
  const t=setTimeout(()=>setPresent(false),DUR_MED_MS);return()=>clearTimeout(t)
 },[open,roleWindow])
 useLayoutEffect(()=>{if(panel.current)panel.current.inert=!open},[open,present])
 // A role change can reflow the composer’s model/login row. Keep the last placement
 // through the brief exit rather than chasing that reflow mid-flight.
 const trackPosition=present&&(!roleWindow||open)
 useLayoutEffect(()=>{
  if(!trackPosition)return
  let f=0,last=''
  const update=()=>{
   const r=anchor.current ? (variant==='menu'?anchor.current:composerFrameOf(anchor.current)).getBoundingClientRect() : undefined
   // 角色弹层（瓷片三行）与添加机器可以比 420 高，但仍然贴着输入框，不像模型设置那样顶到窗口上沿
   const p=r?popupPosition(r,innerWidth,innerHeight,maxHeight,minWidth??(variant==='menu'?200:420),anchored?'anchored':'top'):null
   const placed=p&&roleWindow&&anchor.current?{...p,transformOrigin:roleWindowOrigin(p,anchor.current.getBoundingClientRect(),innerHeight)}:p
   const key=JSON.stringify(placed)
   if(last!==key){last=key;setPosition(placed)}
   f=requestAnimationFrame(update)
  }; update();return()=>cancelAnimationFrame(f)
 },[trackPosition,anchor,maxHeight,minWidth,variant,roleWindow,anchored])
 // 鼠标说不清时（快捷键打开）从触发钮长出来（ui/popOrigin.ts）；角色窗口自己算原点，用不上
 const placed=!!position
 useLayoutEffect(()=>{if(present&&placed&&panel.current&&anchor.current)panel.current.dataset.popFrom=popFrom(anchor.current.getBoundingClientRect())},[present,placed,anchor])
 useEffect(()=>{
  if(!open){focused.current=false;return}
  if(position && panel.current && !focused.current){(variant==='menu'?focusablesIn(panel.current)[0]??panel.current:panel.current).focus({preventScroll:true});focused.current=true}
 },[open,position,variant])
 useEffect(()=>{
  if(!open)return
  const outside=(e:PointerEvent)=>{if(!panel.current?.contains(e.target as Node)&&!anchor.current?.contains(e.target as Node))close.current()}
  const key=(e:KeyboardEvent)=>{if(isImeComposing(e))return;if(e.key==='Escape'&&(e.target as HTMLElement|null)?.classList?.contains('omp-menu-search'))return;if(e.key==='Escape'){e.preventDefault();e.stopPropagation();anchor.current?.focus({preventScroll:true});close.current()}}
  document.addEventListener('pointerdown',outside,true);document.addEventListener('keydown',key,true)
  return()=>{document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',key,true)}
 },[open,anchor])
 if(!present||!position)return null
 // 画布在 window 捕获阶段听 Esc 退出最大化；只在打开时认领它，先关浮层、不缩回对话。
 const surface = <ComposerPopoverContext.Provider value={slots}><div ref={panel} className={`ac-composer-popover${variant==='menu'?' is-menu':roleWindow?' is-role-window':''}`} data-open={open&&(roleWindow||active)} data-esc-claim={open?'':undefined} style={position} role={variant} tabIndex={-1} aria-label={customTitle??title} aria-hidden={!open}
  onKeyDown={e=>{
   if(variant!=='menu'||!panel.current||isImeComposing(e))return
   if(e.key==='Tab'){e.stopPropagation();wrapTab(e,panel.current);return}
   const items=focusablesIn(panel.current), to=menuNavTarget(e.key,items.indexOf(document.activeElement as HTMLElement),items.length)
   if(to!==null){e.preventDefault();e.stopPropagation();items[to].focus({preventScroll:true})}
  }}>
  {variant==='dialog'&&<div className="ac-send-preview-head"><div ref={leading} className="ac-popover-leading"></div><strong>{customTitle??title}</strong>{note}<div ref={actions} className="ac-popover-actions"></div><button type="button" aria-label={t('chat.popover.close',{title})} onClick={()=>{anchor.current?.focus();onClose()}}>×</button></div>}{typeof children==='function'?children():children}
 </div></ComposerPopoverContext.Provider>
 // The role window already owns its reversible, button-anchored scale and waits for
 // its real exit transition. A second enter scale / exit ghost would move the pivot.
 return createPortal(roleWindow ? surface : <PopExit>{surface}</PopExit>, document.body)
}
