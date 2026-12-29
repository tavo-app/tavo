import {useEffect,useState} from 'react'
import type {TestProjectInfo} from '../../../../shared/manualCloudTests'
import {useT} from '../../i18n'
import {SettingGroup} from './SettingGroup'
export function ManualTestProject({id}:{id:string}){
 const t=useT(),[info,setInfo]=useState<TestProjectInfo|null>(),[saving,setSaving]=useState(false),[denied,setDenied]=useState(false)
 useEffect(()=>{
  let seq=0
  const read=()=>{const n=++seq;void window.api.cloudExecution.testProject(id).then(x=>{if(n===seq)setInfo(x)},()=>{if(n===seq)setInfo(null)})}
  const a=window.api.cloudExecution.onChange(read),b=window.api.agentChat.onCloudEvidenceChanged(read);read()
  return ()=>{seq++;a();b()}
 },[id])
 return <SettingGroup title={t('cloud.manual.project')}><div className="cloud-manual-project" data-cloud-project="">
  <p>{info===undefined?t('chat.assetShelf.loading'):info===null||info.grantError?t('cloud.error.configuration'):info.presets.length?t('cloud.manual.grants',{names:info.presets.map(p=>p.id+' v'+p.version).join(', ')}):t('cloud.manual.off')}</p>
  {!!info?.presets.length&&info.nodeId&&info.revision&&<label><input type="checkbox" data-cloud-opt-in="" checked={info.enabled} disabled={saving} onChange={async e=>{
   const on=e.currentTarget.checked;if(!info.nodeId||!info.revision||saving)return
   setSaving(true);setDenied(false)
   try{if(!await window.api.cloudExecution.setManualEnabled({id,nodeId:info.nodeId,revision:info.revision,on}))setDenied(true)}catch{setDenied(true)}finally{setSaving(false)}
  }}/> {t('cloud.manual.optIn')}</label>}
  {!!info?.presets.length&&<p>{t('cloud.manual.pauseHint')}</p>}
  {denied&&<p role="status">{t('cloud.error.policy')}</p>}
  {!!info?.orphans.length&&<details><summary>{t('cloud.manual.history')}</summary>{info.orphans.map(r=><p key={r.id}>{t(`cloud.evidence.${r.state}`)} · <code>{r.id}</code></p>)}</details>}
 </div></SettingGroup>
}
