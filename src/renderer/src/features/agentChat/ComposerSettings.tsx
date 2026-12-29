import { useRef, useState, type ReactNode } from 'react'
import { ComposerPopover } from './ComposerPopover'
import { useT } from '../../i18n.ts'
import { ChipIcon, ChevronDownIcon } from '../../ui/Icons'
import { useOnElement } from '../../ui/effects.ts'
export function ComposerSettings({label,children,disabled=false,maxHeight}:{label:string;children:ReactNode;disabled?:boolean;maxHeight?:number}):JSX.Element {
 const t=useT()
 const [open,setOpen]=useState(false)
 const anchor=useRef<HTMLButtonElement>(null)
 useOnElement(anchor,el=>{
  const root=el.closest('.ac-input-wrap, .ac-composer-box')
  const reveal=()=>setOpen(true)
  root?.addEventListener('composer-settings-open',reveal)
  return()=>root?.removeEventListener('composer-settings-open',reveal)
 })
 // 只在「变成不可用」那一下收起来；不可用期间别处仍能叫它打开
 const [wasDisabled,setWasDisabled]=useState(disabled)
 if(wasDisabled!==disabled){setWasDisabled(disabled);if(disabled)setOpen(false)}
 return <><button ref={anchor} type="button" className="ac-settings-trigger" aria-label={t('chat.settings.title')} aria-description={label} aria-expanded={open} aria-haspopup="dialog" data-tip={label} disabled={disabled} onClick={()=>setOpen(v=>!v)}><ChipIcon size={14}/><span>{label}</span><ChevronDownIcon size={10}/></button>
 <ComposerPopover open={open} anchor={anchor} onClose={()=>setOpen(false)} title={t('chat.settings.title')} maxHeight={maxHeight}><div className="ac-settings-content">{children}</div></ComposerPopover></>
}
