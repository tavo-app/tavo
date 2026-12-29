import {useT} from '../../i18n.ts'
import {useEffect,useId,useRef,type ReactNode,type RefObject} from 'react'
import {PopExit} from '../../ui/PopExit'
/** Native top layer keeps the marketplace grid compact and traps/restores keyboard focus. */
export function PluginSettingsDialog({title,wide=false,busy=false,onClose,children,returnFocus,actions}:{title:string;wide?:boolean;busy?:boolean;onClose:()=>void;children:ReactNode;returnFocus:RefObject<HTMLButtonElement>;actions?:ReactNode}):JSX.Element{
 const tr=useT()
 const ref=useRef<HTMLDialogElement>(null),titleId=useId()
 useEffect(()=>{const dialog=ref.current!;dialog.showModal();return()=>{dialog.close();queueMicrotask(()=>{if(returnFocus.current?.isConnected)returnFocus.current.focus({preventScroll:true})})}},[returnFocus])
 return <PopExit><dialog ref={ref} data-pop="panel" className={"pm-settings"+(wide?" pm-settings-browser":"")} aria-labelledby={titleId} onKeyDown={e=>e.stopPropagation()} onCancel={e=>{e.preventDefault();if(!busy)onClose()}}>
  <header className="pm-settings-head"><h2 id={titleId}>{title}</h2><div className="pm-settings-head-acts">{actions}<button type="button" className="pm-settings-close ui-btn ui-btn--icon" aria-label={tr('panels.pluginSettings.close')} disabled={busy} onClick={onClose}>×</button></div></header>
  <div className="pm-settings-body">{children}</div>
 </dialog></PopExit>
}
