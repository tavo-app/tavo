import {useEffect,useRef,useState} from 'react'
import {useStore} from '../../store'
import {projectIdOfFrame} from '../../store/canvasSlice'
import {useT} from '../../i18n'
import type {CloudReceiptLink} from '../../../../shared/manualCloudTests'
import {EvidenceRows} from './CloudTestEvidence'
import {DOCK_FLASH_EVENT} from './pluginPanelEntry'
import {closeProjectBoard} from '../team/openProjectBoard'
import {PopExit} from '../../ui/PopExit'

/** Only native notification clicks arrive here. Never create a pane, message or plan.
 * If the original destination vanished, show this clicked receipt only. */
export function CloudReceiptNavigation(){
 const t=useT(),[fallback,setFallback]=useState<CloudReceiptLink>(),dialog=useRef<HTMLDialogElement>(null)
 const project=useStore(s=>s.projects.find(p=>p.id===fallback?.projectId))
 useEffect(()=>{
  let version=0
  const off=window.api.cloudExecution.onReceiptClick(link=>{const n=++version;setFallback(undefined)
   void(async()=>{
    const locate=()=>{const s=useStore.getState();if(!s.projects.some(p=>p.id===link.projectId))return
     const f=s.canvas.frames.find(f=>projectIdOfFrame(s.canvas.frames,f.id)===link.projectId&&f.nodes.some(x=>x.id===link.nodeId))
     const node=f?.nodes.find(x=>x.id===link.nodeId)
     return f&&node?.leafId?{s,f,node,leaf:node.leafId}:undefined}
    const hit=locate()
    if(hit){
     closeProjectBoard() // the project board covers the whole window: put it away or the jump can't be seen
     hit.s.setViewMode('canvas');hit.s.setMaximizedNode(null);hit.s.focusCanvasNode(hit.f.id,hit.node.id,{fit:true})
     let revealed=false,openedHistory=false
     for(let i=0;i<28;i++){
      if(n!==version)return
      if(locate()?.leaf!==hit.leaf)break
      const pane=document.querySelector('[data-leaf-id="'+CSS.escape(hit.leaf)+'"]')
      const item=pane?.querySelector<HTMLDetailsElement>('details[data-cloud-test="'+CSS.escape(link.run.id)+'"]')
      if(item&&item.checkVisibility({visibilityProperty:true})){
       item.open=true;item.scrollIntoView({block:'nearest'});item.querySelector('summary')?.focus({preventScroll:true});return
      }
      if(!revealed&&pane?.querySelector('[data-shelf-group=plan]')){
       revealed=true;window.dispatchEvent(new CustomEvent(DOCK_FLASH_EVENT,{detail:{leafId:hit.leaf,id:'plan',reveal:true}}))
      }
      if(i>=8&&!openedHistory){const history=pane?.querySelector<HTMLButtonElement>('[data-plan-filter=history][aria-pressed=false]');if(history){openedHistory=true;history.click()}}
      await new Promise(r=>setTimeout(r,80))
     }
    }
    if(n===version&&useStore.getState().projects.some(p=>p.id===link.projectId))setFallback(link)
   })().catch(()=>{if(n===version)setFallback(link)})
  })
  return ()=>{version++;off()}
 },[])
 useEffect(()=>{if(fallback&&project&&dialog.current&&!dialog.current.open)dialog.current.showModal()},[fallback,project])
 if(!fallback||!project)return null
 return <PopExit><dialog ref={dialog} data-pop="panel" className="ui-card cloud-receipt-dialog" aria-label={t('cloud.manual.project')} onClose={()=>setFallback(undefined)}>
  <p>{t('cloud.manual.readOnly',{project:project.name})}</p><EvidenceRows runs={[fallback.run]} t={t}/>
  <button className="ui-btn ui-btn--sm" type="button" autoFocus onClick={()=>dialog.current?.close()}>{t('cloud.manual.close')}</button>
 </dialog></PopExit>
}
