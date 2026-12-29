import type {T} from '../../../../shared/i18n'
export function RoleContractInput({value,onChange}:{value:string;onChange:(s:string)=>void}){
 return <textarea data-testid="personal-role-contract" rows={5} value={value} onChange={e=>onChange(e.target.value)}/>
}
type Pick={id:string;label:string}
export function RoleModelFields({t,model,effort,models,levels,setModel,setEffort,levelLabel}:{t:T;model:string;effort:string;models:readonly Pick[];levels:readonly Pick[];setModel:(v:string)=>void;setEffort:(v:string)=>void;levelLabel:(id:string,label?:string)=>string}){
 return <div className="prs-fields"><label>{t('chat.roleCards.model')}<select data-testid="personal-role-model" value={model} onChange={e=>{setModel(e.target.value);setEffort('')}}>
  <option value="">{t('chat.roleCards.auto')}</option>{model&&!models.some(m=>m.id===model)&&<option value={model}>{model}</option>}
  {models.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
 <label>{t('chat.roleCards.effort')}<select data-testid="personal-role-effort" value={effort} onChange={e=>setEffort(e.target.value)}>
  <option value="">{t('chat.roleCards.auto')}</option>{effort&&!levels.some(l=>l.id===effort)&&<option value={effort}>{levelLabel(effort)}</option>}
  {levels.map(l=><option key={l.id} value={l.id}>{levelLabel(l.id,l.label)}</option>)}</select></label></div>
}
