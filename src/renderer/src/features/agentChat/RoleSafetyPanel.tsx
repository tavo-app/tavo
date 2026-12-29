import {useEffect,useId,useRef,useState,type ReactNode} from 'react'
import {ChevronDownIcon} from '../../ui/Icons'
import {SwapText} from '../../ui/motion/SwapText'
import {useT} from '../../i18n'
import {isBuiltinAgentId} from '../../../../shared/agentIds'
import {isolationReach,type RoleAccessSummary,type RoleActionView} from '../../../../shared/roleAccessSummary'
import {contractScope,primaryRoleAction,type RoleAction} from './roleContractPresentation'

const sandboxLabel={'read-only':'readonly','workspace-write':'workspace','danger-full-access':'full',unverified:'unknown'} as const

/** 隔离到独立分支的对话才有的两行：能不能写到主工作区、能不能自己提交到分支。只陈述实情，宿主不因此多拦什么。
 *  取值全部来自 shared/roleAccessSummary.ts 的 isolationReach（不在组件里手写落法）；没隔离返回 null，两行都不出 */
function useIsolationRows(facts?:RoleAccessSummary):{main:string;commit:string}|null{
 const t=useT(),reach=facts?isolationReach(facts):null
 if(!reach)return null
 // 「打开终端到这个 worktree」是分支徽标菜单里那一项的名字，直接引用，菜单改名时这里跟着变
 return {main:t(`chat.roleSafety.reach.main.${reach.mainWrite}`),commit:t(`chat.roleSafety.reach.commit.${reach.commit}`,{menu:t('chat.view.menuOpenTerm')})}
}

// Pre-launch picker shows an estimate. Do not reuse it as evidence for a running conversation.
export function RoleAccessFacts({facts}:{facts:RoleAccessSummary}):JSX.Element {
 const t=useT(),lim=(v:RoleAccessSummary['writeTools'])=>t(v==='sandboxed'?'chat.roleSafety.sandboxed':v==='unverified'?'chat.roleSafety.uncertain':v==='restricted'?'chat.roleSafety.restricted':'chat.roleSafety.inherit')
 const iso=useIsolationRows(facts)
 // 默认收起（2026-11-26，15a「五」）：这是七行解释性的估算，原来顶着一个大标题常驻在角色详情中间，把「这张卡是什么」挤到了折叠线以下。
 // 现在和「职责契约」「AI 角色协作」同一档折叠；真要你动手的那一条（Codex 上 AI 自己提交不了）由选角页单独提到常驻区
 return <details data-testid="role-policy-preview">
  <summary>{t('chat.roleSafety.preview')}</summary>
  <dl><dt>{t('chat.roleSafety.tools')}</dt><dd>{lim(facts.writeTools)}</dd>
   <dt>{t('chat.roleSafety.shell')}</dt><dd>{lim(facts.shell)}</dd>
   <dt>{t('chat.roleSafety.sandbox')}</dt><dd>{t(`chat.roleSafety.${sandboxLabel[facts.localSandbox]}`)}</dd>
   {iso&&<><dt>{t('chat.roleSafety.mainWrite')}</dt><dd data-testid="role-preview-main-write">{iso.main}</dd>
    <dt>{t('chat.roleSafety.commit')}</dt><dd data-testid="role-preview-commit">{iso.commit}</dd></>}
   <dt>{t('chat.roleSafety.approvals')}</dt><dd>{t(`chat.roleSafety.${facts.cli}`)}{facts.approvalMode?' · '+facts.approvalMode:''}</dd>
   <dt>{t('chat.roleSafety.outside')}</dt><dd>{t('chat.roleSafety.external')}</dd></dl>
  {facts.cli==='claude'&&facts.shell!=='restricted'&&<p>{t(facts.guardConfigured?'chat.roleSafety.guard':'chat.roleSafety.noGuard')}</p>}
 </details>
}

function FactRow({label,children}:{label:string;children:ReactNode}):JSX.Element {
 return <tr><th scope="row">{label}</th><td>{children}</td></tr>
}

function LivePermissions({facts,delivery,titleId}:{facts?:RoleAccessSummary;delivery?:RoleActionView['systemPrompt'];titleId:string}):JSX.Element {
 const t=useT(),receiptId=useId(),[expanded,setExpanded]=useState(false)
 const iso=useIsolationRows(facts)
 if(!facts)return <p>{t('chat.roleSafety.awaiting')}</p>
 const limit=(v:RoleAccessSummary['writeTools'])=>t(`chat.roleContract.${v==='unverified'?'uncertain':v}`)
 // One native table owns both sections: revealing longer launch labels cannot move the state column.
 return <table className="role-contract-table" aria-labelledby={titleId} data-testid="role-contract-tools">
  <colgroup><col className="role-contract-label-col"/><col/></colgroup>
  <thead><tr><th scope="col">{t('chat.roleContract.item')}</th><th scope="col">{t('chat.roleContract.state')}</th></tr></thead>
  <tbody>
   <FactRow label={t('chat.roleContract.edit')}>{limit(facts.writeTools)}</FactRow>
   <FactRow label={t('chat.roleContract.run')}>{limit(facts.shell)}</FactRow>
   {iso&&<><FactRow label={t('chat.roleSafety.mainWrite')}><span data-testid="role-receipt-main-write">{iso.main}</span></FactRow>
    <FactRow label={t('chat.roleSafety.commit')}><span data-testid="role-receipt-commit">{iso.commit}</span></FactRow></>}
   <FactRow label={t('chat.roleSafety.outside')}>{t('chat.roleContract.separate')}</FactRow>
   <tr><td colSpan={2} className="role-table-section">
    <button type="button" className="role-contract-evidence" aria-expanded={expanded} aria-controls={receiptId} data-testid="role-contract-evidence" onClick={()=>setExpanded(o=>!o)}>
     {t('chat.roleContract.evidence')}<ChevronDownIcon size={12} className="chat-card-chevron"/>
    </button>
   </td></tr>
  </tbody>
  <tbody id={receiptId} hidden={!expanded} data-testid="role-policy-receipt">
   {expanded&&<>
    <FactRow label={t('chat.roleContract.receipt')}>{t('chat.roleSafety.receipt')}</FactRow>
    <FactRow label={t('chat.roleSafety.sandbox')}>{t(`chat.roleSafety.${sandboxLabel[facts.localSandbox]}`)}{facts.cli==='codex'&&<> · {t(facts.nativeSandboxConfirmed?'chat.roleSafety.nativeConfirmed':'chat.roleSafety.flagsOnly')}</>}</FactRow>
    <FactRow label={t('chat.roleSafety.approvals')}>{t(`chat.roleSafety.${facts.cli}`)}{facts.approvalMode?' · '+facts.approvalMode:''}</FactRow>
    {facts.cli==='claude'&&facts.shell!=='restricted'&&<FactRow label={t('chat.roleContract.guard')}>{t(facts.guardConfigured?'chat.roleContract.guardOn':'chat.roleContract.guardUnknown')}</FactRow>}
    {/* 同一行两件事：契约送没送到（会话报过才有，先说），和宿主可能在 docs/roles/ 建章程文件（原来那句，一直都在）。别拆成两行同名的 */}
    <FactRow label={t('chat.roleContract.charter')}>{delivery&&<span className="role-contract-delivery" data-delivery={delivery} data-testid="role-receipt-delivery"><SwapText text={t(`chat.roleContract.delivery.${delivery}`)}/></span>}{t('chat.roleSafety.charter')}</FactRow>
   </>}
  </tbody>
 </table>
}

/** `cli` = 这条会话用的是哪一家，只用来定要不要听送达状态；还不知道就给 undefined，不许漏写 */
export function RoleSafetyPanel({id,cli,label,busy,refresh}:{id:string;cli:string|undefined;label?:{id:string;name:string};busy:boolean;refresh:number}):JSX.Element|null{
 const t=useT(),uid=useId(),[v,setV]=useState<RoleActionView|null>(null),[opened,setOpened]=useState<string|null>(null)
 const [name,setName]=useState(''),[branch,setBranch]=useState(''),[pre,setPre]=useState(''),[post,setPost]=useState(''),[msg,setMsg]=useState(''),[pending,setPending]=useState(false)
 const busyRef=useRef(false),actionRef=useRef<HTMLButtonElement>(null),headRef=useRef<HTMLButtonElement>(null),bodyRef=useRef<HTMLDivElement>(null)
 // 契约的送达状态变了，这一轮未必动（「还没送到 → 已随消息送达」发生在消息发出去的那一刻）：会话推来就重读一次。
 // 对话视图那边不认这条事件，所以在这里自己听；依赖里多这一个数，旧的回答晚到也不会盖掉新的（收尾里的 current）。
 // 前提：对话视图必须先订。会话还没人订时来的事件由 preload 攒着，一次全交给第一个订的（preload/index.ts 的 agentChat.onEvent）——
 // 这里先订就会把对话视图要的那些拿走丢掉。现在是它在 attachTo 里订好、面板才带着这个 id 挂上来；别把面板挪到它前面。
 // 内置三家永远不推这条，不替它们多订一份：只听没有内置身份的（从打开就听，第一次报的也收得到），和已经报过的
 const [told,setTold]=useState(0),listens=(cli!==undefined&&!isBuiltinAgentId(cli))||v?.systemPrompt!==undefined
 useEffect(()=>listens?window.api.agentChat.onEvent(id,e=>{if(e.k==='systemPrompt.state')setTold(n=>n+1)}):undefined,[id,listens])
 // 依赖里有 listens、又排在上面那条后面：开始听之后一定再问一次，开始听之前变的那一下不会漏
 useEffect(()=>{let current=true;void window.api.agentChat.roleActionView(id).then(next=>{if(current)setV(next)}).catch(()=>{if(current)setV(null)});return ()=>{current=false}},[id,busy,refresh,told,listens])
 useEffect(()=>{if(busy)setOpened(o=>o==='merge'||o?.startsWith('report:')?null:o)},[busy])
 if(!v)return null
 const {reportSequence,review,receipt}=v, filename=name||v.role+'-'+new Date().toISOString().slice(0,10)+'-'+(reportSequence??1)
 const scope=contractScope(receipt),roleName=label?.id===v.role&&label.name.trim()?label.name:v.role
 const action=primaryRoleAction(v,busy),keyFor=(a:RoleAction)=>a==='report'?'report:'+reportSequence:a==='review'?'review:'+review?.candidate:'merge'
 const isInfo=opened==='permissions',active=action&&opened===keyFor(action)?action:review&&opened===keyFor('review')?'review':null
 const toggle=(key:string)=>setOpened(o=>o===key?null:key)
 const actionLabel=action==='report'?'chat.roleSafety.report':action==='merge'?'chat.roleContract.merge':review?.state==='pending'&&!busy?'chat.roleContract.record':'chat.roleContract.review'
 function showPreviousReview(){
  if(!review)return
  const trigger=document.activeElement
  setOpened(keyFor('review'))
  requestAnimationFrame(()=>{
   if(document.activeElement===trigger||document.activeElement===document.body)
    bodyRef.current?.querySelector<HTMLElement>('.role-review-heading')?.focus({preventScroll:true})
  })
 }
 function collapseAfterAction(){
  const prior=document.activeElement,restore=bodyRef.current?.contains(prior)
  setOpened(null)
  if(restore)requestAnimationFrame(()=>{if(document.activeElement===prior||document.activeElement===document.body)(actionRef.current??headRef.current)?.focus({preventScroll:true})})
 }
 async function act(merge:boolean){if(busyRef.current||busy)return;busyRef.current=true;setPending(true);setMsg('')
  try{
   const r=merge?await window.api.agentChat.approveRoleFastForward(id,branch.trim(),pre.trim()):await window.api.agentChat.saveRoleReport(id,reportSequence!,filename)
   if(merge&&(r.status==='merged'||r.status==='failed')){setPost('');const next=await window.api.agentChat.roleActionView(id);setV(next)
    if(r.status==='merged'&&next?.review){collapseAfterAction();return}}
   if(r.status==='saved'||r.status==='savedUnlogged'||r.status==='merged')collapseAfterAction()
   setMsg(r.status==='saved'||r.status==='savedUnlogged'?t(r.status==='saved'?'chat.roleSafety.saved':'chat.roleSafety.savedUnlogged',{path:r.relative??''}):r.status==='merged'?t('chat.roleSafety.merged',{sha:r.candidate?.slice(0,12)??''}):t(`chat.roleSafety.${r.status}`))
  }catch{setMsg(t('chat.roleSafety.failed'))}finally{setPending(false);busyRef.current=false}
 }
 async function finish(outcome:'passed'|'failed'){
  if(!v?.review||busyRef.current||busy||!post.trim())return;busyRef.current=true;setPending(true)
  try{const ok=await window.api.agentChat.recordRoleRegression(id,v.review.candidate,outcome,post.trim());setV(await window.api.agentChat.roleActionView(id))
   if(ok){collapseAfterAction();setMsg(outcome==='passed'?t('chat.roleContract.passed'):'')}else setMsg(t('chat.roleSafety.unavailable'))}
  catch{setMsg(t('chat.roleSafety.unavailable'))}finally{busyRef.current=false;setPending(false)}
 }
 return <div className="role-action-shelf chat-card is-quiet is-compact" data-testid="role-action-shelf">
  <div className="role-contract-head">
   <button type="button" className="role-contract-toggle" ref={headRef} data-testid="role-contract-toggle" aria-expanded={isInfo} aria-controls={uid+'-permissions'} onClick={()=>toggle('permissions')}>
    <ChevronDownIcon size={12} className="chat-card-chevron"/>
    <span className="role-contract-line"><strong className="chat-card-title" id={uid+'-title'}>{t('chat.roleContract.heading',{role:roleName})}</strong>
     <span className="role-contract-scope" data-risk={scope==='full'||scope==='fullFlag'||undefined} data-testid="role-contract-scope">{t(`chat.roleContract.${scope}`)}</span>
     {receipt?.cli==='omp'&&receipt.approvalMode==='yolo'&&<span className="role-contract-scope" data-risk="true">{t('chat.roleContract.yolo')}</span>}
    </span>
   </button>
   {action&&<button type="button" className="chat-card-btn is-secondary is-sm" ref={actionRef} data-testid="role-contract-action" aria-controls={uid+'-operation'} aria-expanded={active===action} onClick={()=>toggle(keyFor(action))}>
    {t(active===action?(action==='review'?'chat.roleContract.closeRecord':'chat.roleContract.back'):actionLabel)}
   </button>}
  </div>
  {review&&review.state!=='passed'&&<p className="role-review-state" data-state={review.state} role="status" data-testid="role-review-status">{t(`chat.roleContract.${review.state}`)}</p>}
  <div id={uid+'-permissions'} className="role-action-body" hidden={!isInfo}>
   {isInfo&&<><LivePermissions facts={receipt} delivery={v.systemPrompt} titleId={uid+'-title'}/>{review?.state==='passed'&&<button type="button" className="chat-card-btn is-ghost is-sm role-prior-check" aria-controls={uid+'-operation'} onClick={showPreviousReview}>{t('chat.roleContract.previous')}</button>}</>}
  </div>
  <div id={uid+'-operation'} className="role-action-body" ref={bodyRef} hidden={!active}>
   {active==='report'&&<div className="chat-card-actions role-action-fields">
    <label>{t('chat.roleSafety.reportName')}<input data-testid="report-name" maxLength={83} value={filename} onChange={e=>setName(e.target.value)}/></label>
    <button type="button" className="chat-card-btn is-secondary" data-testid="save-role-report" disabled={pending} onClick={()=>void act(false)}>{t('chat.roleContract.saveCta')}</button>
   </div>}
   {active==='merge'&&<div className="chat-card-actions role-action-fields">
    <label>{t('chat.roleSafety.branch')}<input data-testid="merge-candidate" value={branch} onChange={e=>setBranch(e.target.value)}/></label>
    <label>{t('chat.roleSafety.isolated')}<input data-testid="merge-precheck" maxLength={280} value={pre} onChange={e=>setPre(e.target.value)}/></label>
    <button type="button" className="chat-card-btn is-secondary" data-testid="approve-role-merge" disabled={pending||!branch.trim()||!pre.trim()} onClick={()=>void act(true)}>{t('chat.roleSafety.reviewMerge')}</button>
   </div>}
   {active==='review'&&review&&<>
    <p className="chat-card-title role-review-heading" tabIndex={-1}>{t('chat.roleSafety.regression')} · <code>{review.candidate.slice(0,12)}</code></p>
    <p>{t('chat.roleSafety.isolated')}: {review.pre}</p><p data-testid="merge-regression-state">{t(`chat.roleSafety.post_${review.state}`)} {review.post}</p>
    {review.state==='pending'&&!busy&&<div className="chat-card-actions role-action-fields">
     <label>{t('chat.roleSafety.observation')}<input data-testid="merge-postcheck" maxLength={280} value={post} onChange={e=>setPost(e.target.value)}/></label>
     <button type="button" className="chat-card-btn is-secondary" data-testid="merge-post-pass" disabled={pending||!post.trim()} onClick={()=>void finish('passed')}>{t('chat.roleSafety.recordPass')}</button>
     <button type="button" className="chat-card-btn is-secondary" data-testid="merge-post-fail" disabled={pending||!post.trim()} onClick={()=>void finish('failed')}>{t('chat.roleSafety.recordFail')}</button>
    </div>}
    {action!=='review'&&<button type="button" className="chat-card-btn is-ghost is-sm role-prior-check" onClick={collapseAfterAction}>{t('chat.roleContract.closeRecord')}</button>}
   </>}
  </div>
  {msg&&<p className="chat-card-foot" role="status" data-testid="role-action-result">{msg}</p>}
 </div>
}
