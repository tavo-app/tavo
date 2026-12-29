import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {useExitGhost} from '../../ui/exitGhost.ts'
import {useT} from '../../i18n.ts'
import type {VectorCloseMessage} from '../../../../shared/vectorLifecycle.ts'
import {vectorLifetime} from './lifetimeRegistry.ts'

type Request=Extract<VectorCloseMessage,{kind:'request'}>
/** A normal close/quit must be answerable even when its canvas slot is hidden. */
export function VectorCloseHost(){
  const bridge=window.api.vector
  const [request,setRequest]=useState<Request>(),[busy,setBusy]=useState(false),[failed,setFailed]=useState(false),[closing,setClosing]=useState(false)
  const current=useRef<Request>(),trigger=useRef<HTMLElement|null>(null)
  const settle=(accepted:boolean)=>{
    const pending=current.current
    current.current=undefined;setRequest(undefined);setBusy(false);setFailed(false);setClosing(false)
    if(pending)void bridge.resolveClose(pending.id,accepted).catch(()=>{})
    trigger.current?.focus({preventScroll:true})
  }
  useEffect(()=>bridge.onClose(message=>{
    if(message.kind==='cancel'){
      if(current.current?.id===message.id)settle(false)
      return
    }
    const ops=vectorLifetime(message.sessionId)
    if(!ops||current.current){void bridge.resolveClose(message.id,false);return}
    if(!message.dirty){void ops.close(false).then(ok=>bridge.resolveClose(message.id,ok)).catch(()=>bridge.resolveClose(message.id,false));return}
    trigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null
    current.current=message;setRequest(message);setBusy(false);setFailed(false);setClosing(false)
  }),[bridge]) // Listener owns a ref, not a stale dialog state.
  useEffect(()=>()=>{const pending=current.current;if(pending)void bridge.resolveClose(pending.id,false).catch(()=>{})},[bridge])
  async function choose(save:boolean){
    const pending=current.current
    if(!pending||busy)return
    const ops=vectorLifetime(pending.sessionId)
    if(!ops){settle(false);return}
    setBusy(true);setFailed(false)
    try{
      if(save&&!await ops.save()){if(current.current===pending)setFailed(true);return}
      // Cancel/timeout during a write takes over; completion may save, never silently close.
      if(current.current!==pending||vectorLifetime(pending.sessionId)!==ops)return
      setClosing(true)
      if(!await ops.close(!save)){if(current.current===pending)setFailed(true);return}
      if(current.current===pending)settle(true)
    }catch{if(current.current===pending)setFailed(true)}
    finally{if(current.current===pending){setBusy(false);setClosing(false)}}
  }
  if(!request)return null
  return createPortal(<VectorCloseSurface key={request.id} request={request} busy={busy} closing={closing} failed={failed} onCancel={()=>settle(false)} onChoose={save=>void choose(save)} />,document.body)
}

function VectorCloseSurface({request,busy,closing,failed,onCancel,onChoose}:{request:Request;busy:boolean;closing:boolean;failed:boolean;onCancel:()=>void;onChoose:(save:boolean)=>void}){
  const t=useT(),overlay=useRef<HTMLDivElement>(null),cancelButton=useRef<HTMLButtonElement>(null)
  const titleId='vector-window-close-'+request.id
  useExitGhost(()=>[overlay.current],{scrim:true,cardSelector:'.confirm-dialog'})
  useEffect(()=>{cancelButton.current?.focus()},[])
  useEffect(()=>{if(busy&&!closing)cancelButton.current?.focus()},[busy,closing])
  return (<div ref={overlay} className="confirm-overlay" data-vector-window-close data-pop-scrim onMouseDown={()=>{if(!closing)onCancel()}}
    onKeyDown={e=>{
      e.stopPropagation()
      if(e.key==='Escape'){e.preventDefault();if(!closing)onCancel()}
      if(e.key==='Tab'){
        const buttons=[...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
        const at=buttons.indexOf(document.activeElement as HTMLButtonElement)
        if(buttons.length&&(e.shiftKey?at<=0:at===buttons.length-1)){e.preventDefault();buttons[e.shiftKey?buttons.length-1:0].focus()}
      }
    }}>
    <div className="confirm-dialog" data-pop="panel" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-busy={busy} onMouseDown={e=>e.stopPropagation()}>
      <div className="confirm-message" id={titleId}>{t(request.uncertain?'vector.closeUnknownPrompt':'vector.closePrompt')}</div>
      <ul className="vector-close-documents">{request.names.map((name,i)=><li key={i}>{name}</li>)}</ul>
      {failed&&<div role="alert">{t('vector.error')}</div>}
      <div className="confirm-actions">
        <button type="button" className="ghost-btn" data-vector-window-cancel ref={cancelButton} disabled={closing} onClick={()=>onCancel()}>{t('vector.cancel')}</button>
        <button type="button" className="ghost-btn" data-vector-window-discard disabled={busy} onClick={()=>onChoose(false)}>{t('vector.discard')}</button>
        <button type="button" className="primary-btn" data-vector-window-save disabled={busy||request.uncertain} onClick={()=>onChoose(true)}>{t('vector.saveAll')}</button>
      </div>
    </div>
  </div>)
}
