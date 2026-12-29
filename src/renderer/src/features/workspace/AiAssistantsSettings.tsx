import { useEffect, useState } from 'react'
import { useT } from '../../i18n.ts'
import { CliSetupPanel } from '../agentChat/CliSetupPanel'
import type { CliAuthState, InstallPlan, InstallState } from '../../../../shared/types'
import { nativeHarnessAction } from '../../../../shared/nativeHarness'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import { AcpAssistantRows } from './AcpAssistantRows'
import { harnessActionRun, harnessActionText, harnessDetailText, harnessStateText, useNativeHarness } from './useNativeHarness'

type Kind = 'claude'|'codex'
export function AiAssistantsSettings():React.JSX.Element {
 const tr=useT()
 // 随包的原生 Harness：不用装，但同样要「选服务商 → 登录 → 挑模型」，状态与面板和首启引导共用 useNativeHarness
 const nh=useNativeHarness()
 const nhAction=nativeHarnessAction(nh.view),nhDetail=harnessDetailText(nh.view)
 const [plan,setPlan]=useState<InstallPlan|null>(null)
 const [auth,setAuth]=useState<Partial<Record<Kind,CliAuthState>>>({})
 const [tasks,setTasks]=useState<Partial<Record<Kind,InstallState|null>>>({})
 const [error,setError]=useState('')
 const [picked,setPicked]=useState<Kind|null>(null)
 // 契约回退：上游改了接口时我们已经自动改用用户装过的旧版本。**正常情况下这里是空的、什么都不显示** ——
 // 没出事就不该拿「兼容性」这种词打扰人；真回退了才给一行，让他知道为什么版本号和他装的不一样
 const [fallback,setFallback]=useState<Record<string,string>>({})
 const refresh=():void=>{for(const id of ['claude','codex'] as const)void window.api.cliAuth.check(id).then(s=>setAuth(old=>({...old,[id]:s}))).catch(()=>setError(tr('settings.assistants.errStatus')))}
 useEffect(()=>{
  let active=true
  void window.api.skill.installPlan().then(p=>{if(active)setPlan(p)}).catch(()=>{if(active)setError(tr('settings.assistants.errPlan'))})
  // 读不到就当没回退：这一行是锦上添花，失败不该让整页报错
  void window.api.cliContract.status().then(s=>{if(active)setFallback(s)}).catch(()=>{})
  for(const id of ['claude','codex'] as const){
   void window.api.cliAuth.check(id).then(s=>{if(active)setAuth(old=>({...old,[id]:s}))}).catch(()=>{if(active)setError(tr('settings.assistants.errStatus'))})
   void window.api.cliAuth.installSnapshot(id).then(s=>{if(active)setTasks(old=>({...old,[id]:s}))}).catch(()=>{})
  }
  const off=window.api.cliAuth.onInstall(s=>{setTasks(old=>({...old,[s.cli]:s}));if(s.phase==='done')refresh()})
  return ()=>{active=false;off()}
 },[])
 return <div>
 {error&&<p role="alert" className="ac-login-err">{error}<button onClick={()=>{setError('');refresh()}}>{tr('settings.assistants.recheck')}</button></p>}
 {(['claude','codex'] as const).map(id=>{
 const st=auth[id],t=tasks[id],running=t&&['running','verifying','stopping'].includes(t.phase)
 const isReady=!running&&t?.phase!=='failed'&&t?.phase!=='canceled'&&!!st&&st.installed&&!!st.status?.loggedIn
 const label=running?tr('settings.assistants.installing'):t?.phase==='failed'?tr('settings.assistants.installFailed'):t?.phase==='canceled'?tr('settings.assistants.canceled'):!st?tr('settings.assistants.detecting'):!st.installed?tr('settings.assistants.notInstalled'):st.status?.loggedIn?tr('settings.assistants.ready'):st.status?tr('settings.assistants.needLogin'):tr('settings.assistants.loginUnknown')
 const action=running?tr('settings.assistants.viewProgress'):t?.phase==='failed'?tr('settings.assistants.viewIssue'):isReady?tr('settings.assistants.recheck'):st?.installed?tr('settings.assistants.login'):tr('settings.assistants.install')
 const fb=fallback[id]
 // 回退那一段单独包一层只为挂 data-tip（全局 tooltip）：鼠标放上去才解释为什么版本号和他装的不一样
 return <div className="ac-assistant-row" key={id}><div className="ac-assistant-id"><CliBrandIcon cliId={id} size={20}/><div><strong>{id==='claude'?'Claude Code':'Codex'}</strong><span>{label}{fb&&<span data-tip={tr('settings.assistants.fallbackTip',{name:id==='claude'?'Claude Code':'Codex',version:fb})}>{` · ${tr('settings.assistants.fallback',{version:fb})}`}</span>}</span></div></div><button className="ac-login-retry" disabled={!plan||!st} onClick={()=>isReady?refresh():setPicked(id)}>{action}</button></div>
 })}
 <div className="ac-assistant-row"><div className="ac-assistant-id"><CliBrandIcon cliId="omp" bundled size={20}/><div><strong>{tr('roles.harness.omp')}</strong><span>{harnessStateText(tr,nh.view)}{nhDetail?` · ${nhDetail}`:''}</span></div></div>{nhAction!=='none'&&<button className="ac-login-retry" onClick={()=>harnessActionRun(nh,nhAction)}>{harnessActionText(tr,nhAction)}</button>}</div>
 {nh.openFailed&&<p role="alert" className="ac-login-err">{tr('settings.nativeHarness.openFail')}</p>}
 {/* 新 agent（通用 ACP）接在内置三家后面；一家都没有（开关关着）时什么都不画 */}
 <AcpAssistantRows/>
 {picked&&plan&&<CliSetupPanel cliId={picked} displayName={plan[picked].name} installCmd={plan[picked].options[0]?.cmd} from={auth[picked]?.installed?'login':'install'} onCancel={()=>setPicked(null)} onDone={()=>{setPicked(null);refresh()}}/>}
 {nh.panel}
 {/* 「账号与使用者」2026-11-19 起是设置页里独立的一组（SettingsPanel 里紧跟在本组后面），不再塞在这张卡片底部 */}
 </div>
}
