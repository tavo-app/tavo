import type {WorkerChoice} from '../../../../shared/botWorkerChoice'
import {sameProviderModels,type BotModelCatalog} from '../../../../shared/botConversation'
import type {AgentRole} from '../../../../shared/types'
import {useT} from '../../i18n'
import {RoleContractInput,RoleModelFields} from '../agentChat/RoleParameterFields'
import {effortLabel} from '../agentChat/effortLabel'
import {botEngineName} from './botEngineName'
export function WorkflowRoleFields({card,engine,inherited,catalog,choice,patch}:{card?:AgentRole;engine:string;inherited:string;catalog:BotModelCatalog|null;choice:WorkerChoice;patch:(part:Partial<WorkerChoice>)=>void}){
 const t=useT(),model=choice.model??inherited,models=catalog?sameProviderModels(catalog,inherited).models:[],levels=models.find(o=>o.id===model)?.effortLevels??[]
 return <details className="wf-runtime" data-wf-runtime><summary>{t('botWorkflow.thisRun')}</summary>
  <small>{t('botWorkflow.noWiden')}</small>
  <label className="wf-field">{t('teamUi.bot.inquiry.engine')}<select value={engine} disabled aria-label={t('teamUi.bot.inquiry.engine')}><option value={engine}>{botEngineName(engine)}</option></select></label>
  <RoleModelFields t={t} model={choice.model??''} effort={choice.effort??''} models={models} levels={levels} setModel={v=>patch({model:v||undefined})}
    setEffort={v=>patch({effort:v||undefined})} levelLabel={(v,l)=>effortLabel(t,v,l?[{id:v,label:l}]:[])}/>
  <label className="wf-field">{t('chat.roleCards.contract')}<RoleContractInput value={choice.contract??''} onChange={v=>patch({contract:v.trim()?v:undefined})}/></label>
  <small>{t(card?'botWorkflow.defaultContract':'botWorkflow.noGrant')}</small>
 </details>
}
