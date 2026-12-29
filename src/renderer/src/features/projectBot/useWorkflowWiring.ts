import {useRef,useState,type DragEvent} from 'react'
import type {WorkflowNode} from '../../../../shared/botWorkflow'
import {draftLinkKey,moveDraftLink,WORKFLOW_LINK_MIME,type DraftLink} from './workflowDraftGraph'

type ButtonDrag=DragEvent<HTMLButtonElement>
type Props={nodes:WorkflowNode[];mutable:boolean;apply:(rows:WorkflowNode[])=>void;invalid:()=>void}

/** Wiring is local to one editable graph. Only a gesture originating on this version's handles can change it. */
export function useWorkflowWiring({nodes,mutable,apply,invalid}:Props){
 const [enabled,setEnabled]=useState(false),[armed,setArmed]=useState<DraftLink|null>(null),[over,setOver]=useState<number|null>(null)
 const drag=useRef<{link:DraftLink;rows:WorkflowNode[]}|null>(null)
 function clearDrag(){drag.current=null;setOver(null)}
 function reset(){clearDrag();setArmed(null);setEnabled(false)}
 function toggle(focus:number|null){
  if(!mutable)return
  if(enabled){reset();return}
  setEnabled(true);setArmed(focus===null?null:{from:focus})
 }
 function connect(link:DraftLink,to:number){
  if(!mutable||!enabled)return
  setArmed(null)
  const next=moveDraftLink(nodes,link,to)
  if(next)apply(next);else invalid()
 }
 function choose(i:number):boolean{
  if(!mutable||!enabled)return false
  if(armed)connect(armed,i);else setArmed({from:i})
  return true
 }
 function handle(link:DraftLink){
  const key=draftLinkKey(link)
  return {draggable:true,'aria-pressed':!!armed&&draftLinkKey(armed)===key,onClick:()=>{if(mutable&&enabled)setArmed(armed&&draftLinkKey(armed)===key?null:link)},
   onDragStart:(e:ButtonDrag)=>{
    if(!mutable||!enabled){e.preventDefault();return}
    drag.current={link,rows:nodes};setArmed(link)
    e.dataTransfer.effectAllowed='move';e.dataTransfer.setData(WORKFLOW_LINK_MIME,key)
   },
   onDragEnd:()=>{clearDrag();setArmed(null)}
  }
 }
 function accepts(e:ButtonDrag){
  const live=drag.current
  return mutable&&enabled&&live?.rows===nodes&&Array.from(e.dataTransfer.types).includes(WORKFLOW_LINK_MIME)?live.link:null
 }
 function target(i:number){
  return {'data-wf-link-over':over===i?'yes':undefined,
   onDragOver:(e:ButtonDrag)=>{
    const link=accepts(e);if(!link)return
    const allowed=!!moveDraftLink(nodes,link,i)
    if(allowed){e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='move'}
    setOver(v=>allowed?i:v===i?null:v)
   },
   onDragLeave:(e:ButtonDrag)=>{if(e.relatedTarget instanceof Node&&e.currentTarget.contains(e.relatedTarget))return;setOver(v=>v===i?null:v)},
   onDrop:(e:ButtonDrag)=>{
    const link=accepts(e);if(!link)return
    e.preventDefault();e.stopPropagation()
    const same=e.dataTransfer.getData(WORKFLOW_LINK_MIME)===draftLinkKey(link)
    clearDrag();if(same)connect(link,i)
   }
  }
 }
 return {enabled,armed,reset,toggle,choose,controls:enabled&&mutable?{handle,target}:undefined}
}
export type WorkflowWiringControls=NonNullable<ReturnType<typeof useWorkflowWiring>['controls']>
