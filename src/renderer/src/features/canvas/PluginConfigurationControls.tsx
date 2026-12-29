import {useEffect,useRef,useState} from 'react'
import {useT} from '../../i18n.ts'
import {PluginSettingsDialog} from './PluginSettingsDialog'
import {PluginSettingsIcon} from './PluginSettingsIcon'
import {VaultGate} from '../workspace/VaultGate'
import type {PluginInfo,WikiBaseView} from '../../../../shared/types'
import {WebView} from '../web/WebView'
import {PopExit} from '../../ui/PopExit'
// 2026-09-30 傻瓜式引导：密钥字段按清单 help 显示「获取」按钮与步骤（Jev 仍用原写死地址）；测试连接通过后给「开始对话」（onStartChat）。
// 2026-10-04 分级（docs/design/secrets-ui-20261004.html）：同一时刻只有一个实心按钮 —— 没连通是「保存」，连通后是「开始对话」；
// 说明进 ⓘ，「刷新配置状态」「断开并清除配置」收进标题栏 ⋯ 菜单，断开在窗口里原地确认（原生 <dialog> 顶层会盖住全局确认框）。
/** 密钥字段的获取页：清单声明优先；Jev 旧包没有 help 字段，保留原来的控制台地址 */
export function secretHelpUrl(plugin:PluginInfo,field:NonNullable<PluginInfo['config']>['fields'][number]):string|undefined{
 if(field.type!=='secret')return undefined
 return field.help?.url??(plugin.id==='eas:jev'&&field.id==='api-key'?'https://console.typesafe.ai/':undefined)
}
export function PluginConfigurationControls({plugin,initialOpen=false,onClose,onStartChat}:{plugin:PluginInfo;initialOpen?:boolean;onClose?:()=>void;onStartChat?:()=>void}):JSX.Element{
 const tr=useT()
 const LOCK_MARK='锁定' // i18n-allow: 匹配主进程回的错误原文，不是展示文案
 const [open,setOpen]=useState(initialOpen),[busy,setBusy]=useState(false),[configured,setConfigured]=useState<string[]|null>(null),[draft,setDraft]=useState<Record<string,string|null>>({}),[message,setMessage]=useState('')
 const [keyBrowserUrl,setKeyBrowserUrl]=useState<string|null>(null),keyBrowserOpen=keyBrowserUrl!==null
 const [connected,setConnected]=useState(false)
 const [menu,setMenu]=useState(false),[confirmClear,setConfirmClear]=useState(false)
 const [unlockFor,setUnlockFor]=useState<{action:'save'|'directory'|'test'|'clear';field?:string;baseId?:string}|null>(null)
 const [vaultStatus,setVaultStatus]=useState<Awaited<ReturnType<typeof window.api.secrets.status>>|null>(null)
 const generation=useRef(0)
 // 2026-11-25：声明了 registeredBase 的只读目录字段，多一栏「从软件里已注册的知识库选」。库名 / 类型来自知识库注册表；路径不在这里用，授权在主进程里按 id 取
 const [bases,setBases]=useState<WikiBaseView[]|null>(null)
 const wantsBases=!!plugin.config?.fields.some(f=>f.type==='directory'&&f.registeredBase)
 useEffect(()=>{if(!open||!wantsBases)return;let alive=true;void window.api.wiki.bases().then(l=>{if(alive)setBases(l)}).catch(()=>{if(alive)setBases([])});return()=>{alive=false}},[open,wantsBases,plugin.id])
 const trigger=useRef<HTMLButtonElement>(null)
 const directoryOnly=!!plugin.config?.fields.length&&plugin.config.fields.every(f=>f.type==='directory')
 const label=directoryOnly?tr('panels.pluginCfg.dirLabel'):tr('panels.pluginCfg.connLabel')
 const purpose=directoryOnly?tr('panels.pluginCfg.dirPurpose'):tr('panels.pluginCfg.connPurpose')
 useEffect(()=>()=>{generation.current++},[plugin.id])
 // quiet：打开窗口时自动读一次状态，不是用户点的，成功了不报「已刷新」（2026-10-04 分级：没意义的提示不出现）
 const run=async(action:'status'|'save'|'directory'|'test'|'clear',field?:string,quiet=false,baseId?:string)=>{
  const seq=++generation.current;setBusy(true)
  let succeeded=false
  try{
   if(action!=='status'){
    const vault=await window.api.secrets.status()
    if(seq!==generation.current)return
    if(vault.locked){setVaultStatus(vault);setUnlockFor({action,field,baseId});setMessage(tr('panels.pluginCfg.unlockFirst'));return}
   }
   const result=await window.api.plugins.configuration(action,plugin.id,action==='save'?draft:action==='directory'?(baseId&&field?{field,baseId}:field):undefined)
   if(seq!==generation.current)return
   if(result.ok){succeeded=true;setConfigured(result.configured);setConnected(action==='test'||(action==='status'&&connected));if(!quiet)setMessage(action==='test'?tr('panels.pluginCfg.testOk',{n:result.tools??0}):action==='clear'?tr('panels.pluginCfg.cleared'):action==='save'?tr('panels.pluginCfg.savedMsg'):tr('panels.pluginCfg.refreshed'))}
   else {if(action==='status')setConfigured(null);if(action==='test')setConnected(false);setMessage(result.error)}
  }catch{if(seq===generation.current)setMessage(tr('panels.pluginCfg.opFail'))}
  finally{if(seq===generation.current){setBusy(false);if(succeeded&&(action==='save'||action==='clear'))setDraft({})}}
 }
 useEffect(()=>{if(initialOpen)void run('status',undefined,true)},[])
 return <div className="pm-card-settings" data-plugin-config={plugin.id}>
  {!initialOpen&&<div className="pm-setting-entry"><button className="pm-settings-trigger" ref={trigger} type="button" title={purpose} aria-label={label+'：'+purpose} disabled={busy} onClick={()=>{setOpen(!open);setDraft({});setMessage('');if(!open)void run('status',undefined,true)}}><PluginSettingsIcon/><span>{label}</span></button><span className="pm-setting-tip" role="tooltip">{purpose}</span></div>}
  {open&&<PluginSettingsDialog wide={keyBrowserOpen} returnFocus={trigger} title={plugin.displayName} busy={busy}
   actions={!keyBrowserOpen&&!unlockFor?<div className="pm-more"><button type="button" className="pm-settings-close ui-btn ui-btn--icon" aria-haspopup="menu" aria-expanded={menu} aria-label={tr('panels.pluginCfg.more')} data-tip={tr('panels.pluginCfg.more')} disabled={busy} onClick={()=>setMenu(m=>!m)}>⋯</button>
    {menu&&<PopExit><div className="pm-more-menu" role="menu" onMouseLeave={()=>setMenu(false)}>
     <button type="button" role="menuitem" onClick={()=>{setMenu(false);void run('status')}}>{tr('panels.pluginCfg.refreshStatus')}</button>
     <hr/>
     <button type="button" role="menuitem" className="danger" onClick={()=>{setMenu(false);setConfirmClear(true)}}>{tr('panels.pluginCfg.disconnectClearMenu')}</button>
    </div></PopExit>}</div>:undefined}
   onClose={()=>{setKeyBrowserUrl(null);setOpen(false);setDraft({});setUnlockFor(null);setMenu(false);setConfirmClear(false);generation.current++;onClose?.()}}>{keyBrowserOpen?<div className="pm-key-browser"><button type="button" className="pm-key-return" onClick={()=>setKeyBrowserUrl(null)}>{tr('panels.pluginCfg.backToConn')}</button><WebView url={keyBrowserUrl!} selected/></div>:unlockFor&&vaultStatus?<div className="pm-vault-unlock"><p className="pm-weak">{tr('panels.pluginCfg.unlockThen',{what:unlockFor.action==='save'?tr('panels.pluginCfg.whatSave'):unlockFor.action==='test'?tr('panels.pluginCfg.whatTest'):tr('panels.pluginCfg.whatPrev')})}</p><VaultGate status={vaultStatus} onUnlocked={()=>{const next=unlockFor;setUnlockFor(null);setVaultStatus(null);if(next)void run(next.action,next.field,false,next.baseId)}}/><button type="button" className="pm-text-btn ui-btn ui-btn--ghost ui-btn--lg" onClick={()=>{setUnlockFor(null);setVaultStatus(null)}}>{tr('panels.pluginCfg.backToSettings')}</button></div>:<form className="pm-cfg" autoComplete="off" onSubmit={e=>{e.preventDefault();void run('save')}}>
   {plugin.config?.fields.map(field=>{const saved=configured?.includes(field.id),help=secretHelpUrl(plugin,field)
    return <div key={field.id} className="pm-config-row"><label className="pm-config-field">
    <span className="pm-field-head"><span>{field.label}{field.required?tr('panels.pluginCfg.required'):''}{field.purpose&&<i className="sreq-info" tabIndex={0} data-tip={field.purpose}>i</i>}</span>
     {/* 获取密钥：字段标签右侧的弱链接（同 AI 密钥请求弹窗），没有获取页时这里放保存状态 */}
     {help?<button type="button" disabled={busy} className="pm-key-help" onClick={e=>{e.preventDefault();setKeyBrowserUrl(help)}} aria-label={tr('panels.pluginCfg.getKeyAria')}><u>{tr('panels.pluginCfg.getKeyShort')}</u> ↗</button>:<small>{configured===null?tr('panels.pluginCfg.unknown'):saved?field.type==='directory'?tr('panels.pluginCfg.dirSaved'):tr('panels.pluginCfg.keepBlank'):tr('panels.pluginCfg.notSet')}</small>}
    </span>
    {field.type==='directory'?<>{field.registeredBase&&<div className="pm-base-pick" role="group" aria-label={tr('panels.pluginCfg.baseHead')}><small className="pm-weak">{tr('panels.pluginCfg.baseHead')}</small>{bases===null?null:bases.length?<span className="pm-auth-actions">{bases.map(b=><button key={b.id} type="button" className="ui-btn" disabled={busy||!b.exists} aria-label={tr('panels.pluginCfg.baseUseAria',{name:b.name})} onClick={()=>void run('directory',field.id,false,b.id)}>{b.name}<em className="pm-base-kind">{tr(b.kind==='obsidian'?'panels.pluginCfg.baseKindObsidian':'panels.pluginCfg.baseKindLocal')}</em></button>)}</span>:<small className="pm-weak">{tr('panels.pluginCfg.baseNone')}</small>}</div>}<span className="pm-auth-actions"><button type="button" className="ui-btn" disabled={busy} onClick={()=>void run('directory',field.id)}>{field.access==='read'?tr('panels.pluginCfg.chooseDirRead'):tr('panels.pluginCfg.chooseDirWrite')}</button></span></>:field.type==='enum'?<select disabled={busy} value={draft[field.id]??''} onChange={e=>setDraft(d=>({...d,[field.id]:e.target.value}))}><option value="" disabled>{tr('panels.pluginCfg.chooseOption')}</option>{field.options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>:<input disabled={busy} autoComplete="off" type={field.type==='secret'?'password':'text'} maxLength={field.type==='string'?field.maxLength:16384} placeholder={saved?tr('panels.pluginCfg.keepBlankPlaceholder'):undefined} value={draft[field.id]??''} onChange={e=>setDraft(d=>{const n={...d};if(e.target.value)n[field.id]=e.target.value;else delete n[field.id];return n})}/>}
    {!field.required&&field.type!=='directory'&&<button type="button" className="pm-text-btn ui-btn ui-btn--ghost ui-btn--lg" disabled={busy} onClick={()=>setDraft(d=>({...d,[field.id]:null}))}>{draft[field.id]===null?tr('panels.pluginCfg.clearOnSave'):tr('panels.pluginCfg.clearField')}</button>}
    {field.type==='secret'&&field.help?.steps&&<span className="pm-weak pm-help-steps">{field.help.steps}</span>}
   </label></div>})}
   {confirmClear&&<div className="pm-confirm-clear" role="alert"><p>{tr('panels.pluginCfg.disconnectNote')}</p><div className="pm-confirm-acts"><button type="button" className="pm-text-btn ui-btn ui-btn--ghost ui-btn--lg" onClick={()=>setConfirmClear(false)}>{tr('panels.pluginCfg.cancel')}</button><button type="button" className="pm-danger-btn ui-btn ui-btn--danger-solid ui-btn--lg" disabled={busy} onClick={()=>{setConfirmClear(false);setConnected(false);void run('clear')}}>{tr('panels.pluginCfg.disconnectClear')}</button></div></div>}
   <div className={`pm-cfg-status${connected?' ok':''}`} role="status">{busy?tr('panels.pluginCfg.busy'):message}</div>
   <div className="pm-cfg-foot">
    {/* 安心话与说明（凭证库、六位码 ≠ API 密钥、延迟验证）一律进 ⓘ */}
    <span className="pm-weak">{tr('panels.pluginCfg.storedShort')}<i className="sreq-info" tabIndex={0} data-tip={[tr('panels.pluginCfg.intro',{purpose}),plugin.config?.startup==='deferred'?tr('panels.pluginCfg.deferredNote'):'',message.includes(LOCK_MARK)?tr('panels.pluginCfg.lockNote'):''].filter(Boolean).join('\n')}>i</i></span>
    <span className="pm-cfg-sp"/>
    {connected&&onStartChat&&!busy?<>
     {plugin.config?.fields.some(f=>f.type!=='directory')&&<button className="pm-text-btn ui-btn ui-btn--ghost ui-btn--lg" type="submit" disabled={busy||!Object.keys(draft).length}>{tr('panels.pluginCfg.save')}</button>}
     <button type="button" className="pm-primary pm-start-chat ui-btn ui-btn--primary ui-btn--lg" onClick={()=>{setKeyBrowserUrl(null);setOpen(false);setDraft({});setUnlockFor(null);generation.current++;onStartChat()}}>{tr('panels.pluginCfg.startChat')}</button>
    </>:<>
     {plugin.config?.startup!=='deferred'&&<button type="button" className="pm-text-btn ui-btn ui-btn--ghost ui-btn--lg" disabled={busy||!!Object.keys(draft).length} onClick={()=>void run('test')}>{tr('panels.pluginAccount.test')}</button>}
     {plugin.config?.fields.some(f=>f.type!=='directory')&&<button className="pm-primary pm-settings-save ui-btn ui-btn--primary ui-btn--lg" type="submit" disabled={busy||!Object.keys(draft).length}>{tr('panels.pluginCfg.save')}</button>}
    </>}
   </div>
  </form>}</PluginSettingsDialog>}
 </div>
}
