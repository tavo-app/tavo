// One bounded CAS journal per bound project and Bot. Existing versions are immutable and addressed by (id,version).
import {randomUUID,createHash} from 'node:crypto'
import {planUuid} from '../../shared/botCoordinatorPlan.ts'
import type {BotKey} from '../../shared/projectBot.ts'
import {validWorkflow,recipeFields,type WorkflowForm,type WorkflowRecipe,type WorkflowLibrary} from '../../shared/botWorkflow.ts'
import {containsSecret} from '../assistant/gate.ts'
import {fail,optional,publishNew,readOwned,replaceOwned} from './ownedFiles.ts'
const file='workflow-library.v1.json',limit=1024*1024
const fingerprint=(k:BotKey,revision:string,rows:WorkflowRecipe[])=>createHash('sha256').update(JSON.stringify(['workflow.v1',k.projectId,k.botId,revision,rows])).digest('hex')
const latest=(rows:WorkflowRecipe[])=>Array.from(new Map(rows.map(r=>[r.id,r])).values()).reverse()
export function createWorkflowLibrary(d:{partition(k:BotKey):string;roles():string[]}){
 function load(k:BotKey):{revision:string|null;rows:WorkflowRecipe[]}{
  const bytes=optional(()=>readOwned(d.partition(k),file,limit));if(!bytes)return {revision:null,rows:[]}
  let v;try{v=JSON.parse(bytes.toString('utf8'))}catch{return fail('damaged')}
  if(!recipeFields(v,['revision','rows','digest'])||!planUuid(v.revision)||!Array.isArray(v.rows)||v.rows.length>96||!v.rows.length)return fail('damaged')
  const ids=new Map<string,{version:number;name:string}>(),names=new Set<string>()
  for(const row of v.rows){if(!row||typeof row!=='object')return fail('damaged')
   const {id,version,...form}=row;if(!planUuid(id)||!validWorkflow(form)||version!==(ids.get(id)?.version??0)+1||
      (ids.has(id)?ids.get(id)!.name!==form.name:names.has(form.name)))return fail('damaged')
   ids.set(id,{version,name:form.name});names.add(form.name)
  }
  if(fingerprint(k,v.revision,v.rows)!==v.digest)return fail('damaged')
  return {revision:v.revision,rows:v.rows}
 }
 function read(k:BotKey):WorkflowLibrary{const s=load(k);return {revision:s.revision,items:latest(s.rows)}}
 function save(k:BotKey,base:string|null,input:unknown):WorkflowLibrary{
  if(base!==null&&!planUuid(base)||!validWorkflow(input))return fail('invalid-input')
  const roles=new Set(d.roles())
  if(input.nodes.some(n=>!roles.has(n.role))||[input.name,input.cue,...input.nodes.flatMap(n=>[n.title,n.criteria])].some(containsSecret))return fail('invalid-input')
  const s=load(k);if(s.revision!==base)return fail('binding-conflict')
  const form:WorkflowForm={name:input.name.trim(),cue:input.cue.trim(),automatic:input.automatic,nodes:input.nodes.map(n=>({role:n.role,title:n.title.trim(),criteria:n.criteria.trim(),needs:[...n.needs]}))}
  const old=latest(s.rows).find(r=>r.name===form.name),revision=randomUUID()
  if(s.rows.length>=96||(!old&&latest(s.rows).length>=32))return fail('context-limit')
  const rows=[...s.rows,{...form,id:old?.id??randomUUID(),version:(old?.version??0)+1}]
  const data=JSON.stringify({revision,rows,digest:fingerprint(k,revision,rows)})
  if(Buffer.byteLength(data)>limit)return fail('context-limit')
  const dir=d.partition(k);if(base)replaceOwned(dir,file,data);else publishNew(dir,file,data)
  return {revision,items:latest(rows)}
 }
 function version(k:BotKey,id:string,n:number){if(!planUuid(id)||!Number.isSafeInteger(n)||n<1)return fail('invalid-input')
  return load(k).rows.find(r=>r.id===id&&r.version===n)??null}
 return {read,save,version}
}
