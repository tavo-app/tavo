import {useEffect,useId,useRef,type ReactNode} from 'react'
import {createPortal} from 'react-dom'
import {useT} from '../../i18n'
import {CloseIcon,GitBranchIcon} from '../../ui/Icons'
import {PopExit} from '../../ui/PopExit'
import {useFocusTrap} from '../../ui/useFocusTrap'
import {isImeComposing} from '../../ui/imeEnter'

type Props={title:string;context:string;viewKey:string;mode:'batch'|'recipe';busy:boolean;
 nestedOpen?:boolean;tools?:ReactNode;children:ReactNode;footer?:ReactNode;onClose:()=>void;onEscape?:()=>boolean}

export function BotWorkflowDialog({title,context,viewKey,mode,busy,tools,children,footer,onClose,onEscape,nestedOpen=false}:Props){
 const t=useT(),id=useId(),box=useRef<HTMLElement>(null),scroll=useRef<HTMLDivElement>(null)
 const closeRef=useRef(onClose);closeRef.current=onClose
 const escapeRef=useRef(onEscape);escapeRef.current=onEscape
 const busyRef=useRef(busy);busyRef.current=busy
 useFocusTrap(box,'[data-wf-dialog-heading]',!nestedOpen)
 useEffect(()=>{
  scroll.current?.scrollTo(0,0)
  box.current?.querySelector<HTMLElement>('[data-wf-dialog-heading]')?.focus({preventScroll:true})
 },[viewKey])
 useEffect(()=>{
  function escape(e:KeyboardEvent){
   if(e.key!=='Escape'||e.defaultPrevented||isImeComposing(e))return
   const el=document.activeElement
   if(!box.current||el&&el!==document.body&&!box.current.contains(el))return
   if(document.querySelector('.confirm-overlay:not([data-pop-ghost] *)'))return
   e.preventDefault();e.stopPropagation()
   if(!busyRef.current&&!escapeRef.current?.())closeRef.current()
  }
  window.addEventListener('keydown',escape,true)
  return ()=>window.removeEventListener('keydown',escape,true)
 },[])
 return createPortal(<PopExit>
  <div className="wf-scrim" data-workbench-modal data-rp-portal data-tk-keep onMouseDown={e=>{e.stopPropagation();if(e.target===e.currentTarget){e.preventDefault();if(!busy)onClose()}}}>
   <section className="wf-dialog" data-workflow-dialog data-workflow-mode={mode} data-esc-claim ref={box} tabIndex={-1}
    role="dialog" aria-modal="true" aria-labelledby={id} aria-busy={busy||undefined}>
    <header className="wf-dialog-head">
     <span className="wf-dialog-mark" aria-hidden="true"><GitBranchIcon size={20}/></span>
     <div className="wf-dialog-title"><small dir="auto">{context}</small><h2 id={id} tabIndex={-1} data-wf-dialog-heading dir="auto">{title}</h2></div>
     <div className="wf-dialog-tools">{tools}<button type="button" className="ui-btn ui-btn--sm ui-btn--icon ui-btn--ghost"
       aria-label={t('botWorkflow.close')} data-wf-close disabled={busy} onClick={onClose}><CloseIcon size={16}/></button></div>
    </header>
    <div className="wf-dialog-scroll" ref={scroll} data-workflow-panel>{children}</div>
    {footer&&<footer className="wf-dialog-foot">{footer}</footer>}
   </section>
  </div>
 </PopExit>,document.body)
}
