import {createHash} from 'node:crypto'
import type {AgentRole,HarnessId} from '../../shared/types.ts'
import type {PlanRole,PlanRecord} from '../../shared/botCoordinatorPlan.ts'
import type {BotModelCatalog,BotConversationParams} from '../../shared/botConversation.ts'
import {validateWorkerChoice,type WorkerSnapshot} from '../../shared/botWorkerChoice.ts'
import {validPersonalRoleContract} from '../../shared/personalRoleContract.ts'
import {assertPick} from './textModelScope.ts'
import {fail} from './ownedFiles.ts'
type IO={catalog(engine:string):Promise<BotModelCatalog>;registered(engine:string,role:PlanRole):boolean;target(engine:string,p:BotConversationParams):Promise<string>}
const seal=(rev:string,role:string,engine:string,target:string)=>createHash('sha256').update(JSON.stringify(['worker-recipient/v1',rev,role,engine,target])).digest('hex')
export const recipientMatches=(s:WorkerSnapshot,rev:string,target:string)=>s.recipient===seal(rev,s.role,s.engine,target)
export async function captureWorker(d:IO,rev:string,card:AgentRole,coordinator:string,base:PlanRecord['params'],input:unknown):Promise<WorkerSnapshot>{
 const choice=validateWorkerChoice(input);if(!choice)return fail('invalid-input')
 const role=card.id as PlanRole,engine=choice.engine??(card.kind==='auto'?coordinator:card.kind)
 if(!d.registered(engine,role))return fail('text-worker-unsupported')
 const catalog=await d.catalog(engine),kind=engine as HarnessId,same=engine===coordinator
 const inherited=card.model?.[kind]??(same?base.model:undefined)??catalog.defaultModel
 const model=choice.model??(inherited&&(catalog.templateModels?.[inherited]??inherited))
 if(!model)return fail('invalid-model')
 const defaultEffort=card.effort?.[kind]??(same&&inherited===base.model?base.effort:undefined)
 const compatible=catalog.models.find(m=>m.id===model)?.effortLevels?.some(level=>level.id===defaultEffort)
 const effort=choice.effort??(!choice.model||compatible?defaultEffort:undefined)
 const params={model,...(effort&&{effort})},contract=choice.contract??card.contract
 if(!validPersonalRoleContract(contract))return fail('text-role-policy')
 assertPick(catalog,params)
 const target=await d.target(engine,params)
 return {role,engine,...params,contract,choice,recipient:seal(rev,role,engine,target)}
}
