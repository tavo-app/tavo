// Standalone local state machine, shared by Electron and the original Claude Code's hooks.
// No model client, socket, credentials, subprocess or executable project files in this module.
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import {readContract,checkDelivery} from './native-handoff-contract.mjs'
const bad=()=>{throw Error('Unavailable subscription batch')}
// Never consume a multiply linked file. A normal publication briefly has two names.
class PendingPublication extends Error {
 constructor(file,fd){super('Unavailable subscription batch');this.file=file
  const {dev,ino}=fs.fstatSync(fd,{bigint:true});this.dev=dev;this.ino=ino}
}
export const isUnsettledPublication=e=>e instanceof PendingPublication
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x)
const sha=s=>createHash('sha256').update(s,'utf8').digest('hex')
const boundedText=(s,n)=>typeof s==='string'&&Buffer.byteLength(s)<=n&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s)&&Buffer.from(s).toString()===s
const text=(s,n)=>boundedText(s,n)&&s.trim().length>0
const deliveryText=(m,s)=>m.v===2?boundedText(s,16384):text(s,16384)
const exact=(o,keys)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k))
const terminal=new Set(['completed','returned','invalid','interrupted','cancelled'])
const next={prepared:['opened'],opened:['claim-builder'],'claim-builder':['building'],building:['review','invalid'],
 review:['accepted','returned'],accepted:['claim-inspector'],'claim-inspector':['inspecting'],inspecting:['completed','returned','invalid']}
function folder(d){
 const s=fs.lstatSync(d)
 if(!s.isDirectory()||fs.realpathSync(d)!==d||(s.mode&0o077)!==0||s.uid!==process.getuid?.())bad()
}
function read(d,n,optional=false){
 folder(d);let fd
 try{fd=fs.openSync(path.join(d,n),fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)}
 catch(e){if(optional&&e.code==='ENOENT')return null;throw e}
 try{const s=fs.fstatSync(fd);if(!s.isFile()||s.uid!==process.getuid?.()||(s.mode&0o077)||s.size>128*1024)bad()
 if(s.nlink===2)throw new PendingPublication(n,fd)
 if(s.nlink!==1)bad()
 const b=Buffer.alloc(s.size);if(fs.readSync(fd,b,0,b.length,0)!==b.length||s.size!==fs.fstatSync(fd).size)bad()
 return JSON.parse(b.toString('utf8'))}finally{fs.closeSync(fd)}
}
// link publishes a complete immutable record only if absent, so racing starts, UI decisions,
// hook completions and cancellations cannot replace each other. Unknown state never restarts.
function publish(d,n,v){
 folder(d);const p=path.join(d,'.new-'+randomUUID()),fd=fs.openSync(p,'wx',0o600)
 try {try{fs.writeFileSync(fd,JSON.stringify(v));fs.fsyncSync(fd)}finally{fs.closeSync(fd)};fs.linkSync(p,path.join(d,n))}
 finally{fs.unlinkSync(p)}
 // Persist both directory entries together, after releasing the private staging name.
 const folderFd=fs.openSync(d,'r');try{fs.fsyncSync(folderFd)}finally{fs.closeSync(folderFd)}
}
function validate(m){
 const structured=m?.v===2
 if(!exact(m,['v','session','revision','scope','deliverable','acceptance','stamp','roles','lang',...(structured?['handoffContract']:[])])||
    (structured?(typeof m.handoffContract!=='string'||readContract(m.handoffContract).canonical!==m.handoffContract):m.v!==1)||!uuid(m.session)||!uuid(m.revision)||
    !/^[a-f0-9]{64}$/.test(m.stamp)||!['zh','en'].includes(m.lang)||![m.scope,m.deliverable,m.acceptance].every(x=>text(x,8192))||
    !exact(m.roles,['builder','inspector']))bad()
 for(const r of Object.values(m.roles)){
  if(!exact(r,['contract','model','effort'])||!text(r.contract,48_000)||
    (r.model!==null&&!/^(opus|sonnet|haiku|claude-[a-z0-9-]{1,78})$/.test(r.model))||
    (r.effort!==null&&!['low','medium','high','max','xhigh'].includes(r.effort)))bad()
 }
 return m
}
export function initialize(d,m){publish(d,'batch.json',validate(m))}
export const manifest=d=>validate(read(d,'batch.json'))
function snapshot(d){
 const m=manifest(d);let v={phase:'prepared'},i=1,acceptedTextSha256
 for(;i<=12;i++){const row=read(d,'step-'+i+'.json',true);if(!row)break
 const phase=row.phase
 if(row.session!==m.session||row.previous!==v.phase||terminal.has(v.phase)||
    !(next[v.phase]?.includes(phase)||phase==='cancelled'||(phase==='interrupted'&&v.phase!=='prepared')))bad()
 const keys=['session','previous','phase']
 if(phase==='building'||phase==='inspecting'){keys.push('actor');if(!ident(row.actor))bad()}
 if(phase==='review'){keys.push('delivery','digest');if(!deliveryText(m,row.delivery)||row.digest!==sha(row.delivery))bad()}
 if(v.phase==='review'&&(phase==='accepted'||phase==='returned')){keys.push('reviewedDigest');if(row.reviewedDigest!==v.digest)bad()}
 if(v.phase==='inspecting'&&(phase==='completed'||phase==='returned')){keys.push('result');if(!text(row.result,3000)||v.reviewedDigest!==v.digest)bad()}
 if(v.phase==='review'&&phase==='accepted'&&m.v===2){
   keys.push('contractDigest')
   if(row.contractDigest!==sha(m.handoffContract)||!checkDelivery(v.delivery,m.handoffContract).pass)bad()
 }
 if(!exact(row,keys))bad()
 // The validated human acceptance is a historical fact, not the inspector's verdict.
 if(phase==='accepted')acceptedTextSha256=row.reviewedDigest
 v={...v,...row}}
 if(i>12)bad()
 return {m,v,at:i,acceptedTextSha256}
}
// The only retried operation is a read of the same immutable record. Never run a
// transition, tool, callback, or process in this loop. Fail closed on substitution,
// sustained ambiguity, invalid records, or any other storage error.
async function stableSnapshot(d){
 const deadline=performance.now()+250,held=new Map()
 const sameRecords=()=>{for(const [name,old] of held){
  const now=fs.lstatSync(path.join(d,name),{bigint:true})
  if(now.dev!==old.dev||now.ino!==old.ino)bad()
 }}
 for(;;){
  sameRecords()
  try{const s=snapshot(d);sameRecords();return s}
  catch(e){
   if(!(e instanceof PendingPublication)||performance.now()>=deadline)throw e
   const old=held.get(e.file);if(old&&(old.dev!==e.dev||old.ino!==e.ino))bad()
   held.set(e.file,e);await new Promise(resolve=>setTimeout(resolve,8))
   if(performance.now()>=deadline)throw e
  }
 }
}
// Read-only presentation of a confirmed text contract; never change the sealed bytes,
// inspector verdict, transitions or permissions. Only explicit forms opt in, not a mention
// of "one line" in examples, a role, the task scope or a worker's reply.
const lineBreak=/\r\n|[\n\r\u0085\u2028\u2029]/u
const formatHeader=/^(?:格式\s*[:：]|format\s*:)[ \t]*(.*)$/iu
const oneLineLabel=/^(?:一行(?:文字|文本)?|单行(?:文字|文本)?|(?:one|a single|single)[ -]line(?: of text)?)[。.]?$/iu
// Standalone instructions only. Do not try to infer a format from unrestricted prose.
const oneLineInstruction=/^(?:(?:仅|只)(?:需|要)?(?:输出|给出|写)(?:一行|单行)(?:文字|文本)?|(?:return|write|output|provide) (?:exactly |only |just )?(?:one|a single) line(?: of text)?)[。.]?$/iu
// The shipped v1 synthetic acceptance predates format headers. Recognize its complete
// deliverable, not an arbitrary sentence beginning with "一行文字，写出…".
const legacyOneLine=/^(?:一行|单行)(?:文字|文本)[，,][ \t]*(?:写出|给出)净额(?:及|和)算式[。.]?$/u
// Abstain if either approved field describes a competing line layout or waives the
// limit. These are vetoes only; no word in unrestricted prose can enable a check.
const otherLineLayout=/(?:多行|分行|换行|[两二三四五六七八九十]行|(?:[2-9]|\d{2,})\s*行|每[项条段][^，。\n]{0,5}一行|\b(?:multi[ -]?line|(?:multiple|several|two|three|four|[2-9]|\d{2,})[ -]+lines?|(?:one|a single) line (?:per|for each)\b|line breaks?\b))/iu
const lineLimitWaived=/(?:行数|格式)\s*(?:不[限拘]|任选|随意|自由|不作要求)|(?:不限|任意)(?:格式|行数)|(?:一行|单行)(?:文字|文本)?(?:是)?可选|(?:不必|不用|无需|不要求)(?:只|仅)?(?:写|输出)?(?:一行|单行)|\b(?:no (?:line|format) (?:limit|restriction|requirement)|(?:line count|format) (?:is )?(?:unrestricted|optional|flexible)|(?:one|single)[ -]line(?: (?:format|output))? (?:is )?(?:optional|not required))\b/iu
function oneLineRequired(m){
 const values=[m.deliverable.trim(),m.acceptance.trim()]
 if(values.some(s=>otherLineLayout.test(s)||lineLimitWaived.test(s)))return false
 const fields=values.map(x=>x.split(lineBreak).map(l=>l.trim()))
 const headers=fields.flatMap(lines=>lines.map((l,i)=>({i,match:formatHeader.exec(l)})).filter(h=>h.match))
 // Other formats and conflicting declarations are not instructions to guess.
 if(headers.length)return headers.some(h=>h.i===0)&&headers.every(h=>oneLineLabel.test(h.match[1]))
 return values.some(s=>oneLineLabel.test(s)||oneLineInstruction.test(s))||legacyOneLine.test(values[0])
}
function project({m,v}){
 const out={phase:v.phase,...(v.digest?{digest:v.digest,delivery:v.delivery}:{}),...(v.result?{result:v.result}:{})}
 if(m.v===2){
  out.handoffContract=m.handoffContract
  if(typeof v.delivery==='string')out.handoffCheck=checkDelivery(v.delivery,m.handoffContract)
 }
 if(v.delivery&&oneLineRequired(m)){
  const nonemptyLines=v.delivery.split(lineBreak).filter(l=>l.trim()!=='').length
  out.formatCheck={rule:'one-line',nonemptyLines,pass:nonemptyLines===1}
 }
 return out
}
// Main-process archive source: validate history with its manifest, which stays in main
// for ownership checks. Never return step bodies, review prose or a way to relaunch.
export function readBatchHistoryFacts(d){
 const {m,v,acceptedTextSha256}=snapshot(d)
 return {m,phase:v.phase,acceptedTextSha256}
}
// Transcript-only body + manifest from the same verified snapshot. Callers still verify ownership.
export function readBatchTranscriptFacts(d){const s=snapshot(d);return {m:s.m,batch:project(s)}}
export const view=d=>project(snapshot(d))
export const viewWhenStable=async d=>project(await stableSnapshot(d))
const write=(d,s,phase,fields={})=>publish(d,'step-'+s.at+'.json',{session:s.m.session,previous:s.v.phase,phase,...fields})
function commitTransition(d,s,action,digest){
 const p=s.v.phase
 if(terminal.has(p))bad()
 if(action==='open'&&p==='prepared')write(d,s,'opened')
 else if(action==='close'&&p!=='prepared')write(d,s,'interrupted')
 else if(action==='cancel')write(d,s,'cancelled')
 else if((action==='accept'||action==='reject')&&p==='review'&&digest===s.v.digest){
   const gated=action==='accept'&&s.m.v===2
   if(gated&&!checkDelivery(s.v.delivery,s.m.handoffContract).pass)bad()
   write(d,s,action==='accept'?'accepted':'returned',{reviewedDigest:digest,...(gated?{contractDigest:sha(s.m.handoffContract)}:{})})
 }
 else bad()
}
export function transition(d,action,digest){
 commitTransition(d,snapshot(d),action,digest);return view(d)
}
export async function transitionWhenStable(d,action,digest,beforeCommit){
 const s=await stableSnapshot(d)
 beforeCommit?.();commitTransition(d,s,action,digest)
 return viewWhenStable(d)
}
const deny=()=>({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:'Not authorized for this batch. Stop; do not retry.'}})
const ident=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(id)
function applyHook(d,e,s){
 const pre=e.hook_event_name==='PreToolUse',{m,v}=s
 if(e.session_id!==m.session||terminal.has(v.phase))return pre?deny():{}
 if(pre){
  const a=e.tool_input,role=v.phase==='opened'?'builder':v.phase==='accepted'?'inspector':null
  if(!role||e.agent_id||e.agent_type||!['Agent','Task'].includes(e.tool_name)||!a||a.subagent_type!=='et-'+role||
     a.run_in_background||Object.keys(a).some(k=>!['prompt','description','subagent_type','run_in_background'].includes(k)))return deny()
  const terms=JSON.stringify({scope:m.scope,deliverable:m.deliverable,acceptance:m.acceptance})
  const packet=role==='builder'?'Return the complete text deliverable. Do not claim to have changed files or run tests.':
    'Review ONLY these immutable delivered bytes. Reply with exactly one JSON object: {"verdict":"pass" or "return","summary":"your reasoning"}.\n'+JSON.stringify({sha256:v.digest,delivery:v.delivery})
  const format=m.v===2?'\nTask-only handoff: return exactly one bare JSON object; no prose, Markdown, duplicates or extra fields. All keys are required. A type name describes the value type; an array lists the only allowed literal values. Contract: '+m.handoffContract:''
  const prompt=m.roles[role].contract+'\n只处理本次文字交付，不读取文件、不执行命令、不再派工。可读的交付和解释请用'+(m.lang==='en'?'英文':'中文')+'。\n'+terms+'\n'+packet+(role==='builder'?format:'')
  write(d,s,'claim-'+role)
  return {hookSpecificOutput:{hookEventName:'PreToolUse',updatedInput:{subagent_type:'et-'+role,description:'Project Bot: '+role,run_in_background:false,prompt}}}
 }
 const role=e.agent_type==='et-builder'?'builder':e.agent_type==='et-inspector'?'inspector':null
 if(e.hook_event_name==='SubagentStart'&&role&&ident(e.agent_id)&&v.phase==='claim-'+role)
   write(d,s,role==='builder'?'building':'inspecting',{actor:e.agent_id})
 if(e.hook_event_name==='SubagentStop'&&role&&ident(e.agent_id)&&v.actor===e.agent_id&&v.phase===(role==='builder'?'building':'inspecting')){
   const content=e.last_assistant_message
   if(!(role==='builder'?deliveryText(m,content):text(content,16384))||e.stop_hook_active===true)write(d,s,'invalid')
   else if(role==='builder')write(d,s,'review',{delivery:content,digest:sha(content)})
   else {let r;try{r=JSON.parse(content)}catch{}
     if(exact(r,['verdict','summary'])&&['pass','return'].includes(r.verdict)&&text(r.summary,3000))write(d,s,r.verdict==='pass'?'completed':'returned',{result:r.summary})
     else write(d,s,'invalid')}
 }
 return {}
}
function failedHook(e){if(e.hook_event_name==='PreToolUse')return deny();throw Error('Native event was not recorded')}
export function onHook(d,e){try{return applyHook(d,e,snapshot(d))}catch{return failedHook(e)}}
export async function onHookWhenStable(d,e){
 try{const s=await stableSnapshot(d);return applyHook(d,e,s)}catch{return failedHook(e)}
}
export function cliArgs(m,settings){
 const agents=Object.fromEntries(Object.entries(m.roles).map(([role,r])=>['et-'+role,{
  description:role==='builder'?'Create the batch text delivery.':'Independently review the accepted text.',
  prompt:'Use only the batch instructions supplied by the local handoff hook; if missing, stop. Do not use any tools.',
  tools:[],disallowedTools:['Agent','Task','Bash','Read','Write','Edit','WebFetch','WebSearch'],maxTurns:2,
  ...(r.model?{model:r.model}:{}),...(r.effort?{effort:r.effort}:{})
 }]))
 const guide='You coordinate one user-started native batch. On start delegate ONCE to et-builder in foreground using Agent; do not do its work. After the builder returns, delegate ONCE to et-inspector in foreground. The local gate waits for the user to accept the delivery in the app. If the gate times out before acceptance, stop until the user explicitly continues. If denied, stopped or out of quota, stop, never retry, never fall back. Do not claim success yourself.'
 return ['--restricted','--disable-slash-commands','--no-chrome','--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--settings',settings,'--permission-mode','default','--session-id',m.session,'--system-prompt',guide,'--agents',JSON.stringify(agents),'--tools','Agent']
}
export const isSubscriptionRouteOverride=k=>/^(ANTHROPIC_|CLAUDE_CODE_(OAUTH_TOKEN|USE_|API_KEY|CUSTOM)|AWS_BEARER_TOKEN|NODE_OPTIONS|DYLD_|SSL_CERT_FILE|NODE_EXTRA_CA_CERTS)/.test(k)
export function launchEnv(source){
 if(!source.HOME||!path.isAbsolute(source.HOME)||Object.keys(source).some(k=>isSubscriptionRouteOverride(k)&&source[k]))bad()
 const env={PATH:'/usr/bin:/bin:/usr/sbin:/sbin',CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',CLAUDE_CODE_DISABLE_AUTO_MEMORY:'1',CLAUDE_CODE_DISABLE_CLAUDE_MDS:'1',CLAUDE_CODE_DISABLE_BG_EXIT_HANDOFF:'1',CLAUDE_CODE_FORK_SUBAGENT:'0',DISABLE_AUTOUPDATER:'1'}
 for(const k of ['HOME','USER','LOGNAME','LANG','LC_ALL','TERM','COLORTERM','TMPDIR','CLAUDE_CONFIG_DIR'])if(source[k])env[k]=source[k]
 return env
}
export const fromSubscription=s=>s?.loggedIn===true&&s.authMethod==='claude.ai'&&s.apiProvider==='firstParty'&&['pro','max'].includes(s.subscriptionType?.toLowerCase?.())
export const quote=s=>"'"+s.replaceAll("'","'\\''")+"'"

export function hookSettings(command){
 return {disableAllHooks:false,autoMemoryEnabled:false,permissions:{defaultMode:'default'},hooks:Object.fromEntries(['PreToolUse','SubagentStart','SubagentStop'].map(event=>[event,[{matcher:'',hooks:[{type:'command',command,timeout:event==='PreToolUse'?165:15}]}]]))}
}
