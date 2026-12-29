// Evaluate settings without loading hooks, resolving credentials, or writing user preferences.
// Restricted Claude ignores local settings; forward deny rules explicitly or refuse to launch.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import {createRuntimePolicy,assertRuntimeRole,fixedRoleTools} from './claude-fixed-runtime-policy.mjs'
const bad=()=>{throw Error('policy')}
// JSON.parse first validates syntax but accepts duplicate keys. Refuse ambiguity at any depth;
// never pass parse errors containing fragments of a private settings file to a caller.
function policyJson(bytes){
 try{
  const source=new TextDecoder('utf-8',{fatal:true}).decode(bytes),value=JSON.parse(source)
  const stack=[],tokens=/"(?:\\[\s\S]|[^"\\])*"|[{}\[\]]/g,colon=/[\t\r\n ]*:/y
  for(const m of source.matchAll(tokens)){
   const s=m[0]
   if(s==='{'||s==='['){if(stack.length>=64)bad();stack.push(s==='{'?new Set():null)}
   else if(s==='}'||s===']')stack.pop()
   else if(stack.at(-1)){colon.lastIndex=m.index+s.length;if(!colon.test(source))continue
    const key=JSON.parse(s),keys=stack.at(-1);if(keys.has(key))bad();keys.add(key)}
  }
  return value
 }catch{bad()}
}
function file(p){
 const st=fs.lstatSync(p,{bigint:true,throwIfNoEntry:false})
 if(!st)return
 if(!st.isFile()||st.nlink!==1n||st.size>65536n||Number(st.uid)!==process.getuid()||(Number(st.mode)&0o022)||fs.realpathSync(p)!==p)bad()
 const witness=meta(st),size=Number(st.size)
 const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NONBLOCK|fs.constants.O_NOFOLLOW)
 try{if(meta(fs.fstatSync(fd,{bigint:true}))!==witness)bad()
  const buf=Buffer.alloc(size);if(fs.readSync(fd,buf,0,size,0)!==size||meta(fs.fstatSync(fd,{bigint:true}))!==witness||
   meta(fs.lstatSync(p,{bigint:true}))!==witness||fs.realpathSync(p)!==p)bad()
  return policyJson(buf)
 }finally{fs.closeSync(fd)}
}
function scan(home,config,project,cwd,onInstruction){
 for(const root of [home,config,project,cwd])if(!path.isAbsolute(root)||fs.realpathSync(root)!==root)bad()
 const seen=new Set()
 const record=p=>{if(!seen.has(p)&&fs.lstatSync(p,{throwIfNoEntry:false})){seen.add(p);onInstruction(p)}}
 const policy=createRuntimePolicy()
 const dirs=new Set([config,path.join(home,'.claude')])
 const present=p=>fs.lstatSync(p,{throwIfNoEntry:false})!==undefined
 for(const root of [project,cwd]){let d=root;for(;;){for(const n of ['CLAUDE.md','CLAUDE.local.md'])record(path.join(d,n))
   // Do not drop an alternative instruction source in an ancestor or an AGENTS-only project.
   if(present(path.join(d,'AGENTS.md'))&&!present(path.join(d,'CLAUDE.md'))&&!present(path.join(d,'.claude','CLAUDE.md')))bad()
   dirs.add(path.join(d,'.claude'));const a=path.dirname(d);if(a===d)break;d=a}}
 for(const d of dirs){
  const s=fs.lstatSync(d,{throwIfNoEntry:false});if(s&&(!s.isDirectory()||s.isSymbolicLink()||fs.realpathSync(d)!==d))bad()
  for(const n of ['CLAUDE.md','CLAUDE.local.md'])record(path.join(d,n))
  if(['remote-settings.json','managed-settings.json','managed-settings.d'].some(n=>present(path.join(d,n))))bad()
  const rules=path.join(d,'rules');if(present(rules)){const r=fs.lstatSync(rules);if(!r.isDirectory()||r.isSymbolicLink()||fs.readdirSync(rules).length)bad()}
  const origin=d===config||d===path.join(home,'.claude')?'personal':d===path.join(project,'.claude')?'project':'ancestor'
  for(const n of ['settings.json','settings.local.json']){const v=file(path.join(d,n));if(v!==undefined)policy.inspect(v,origin)}
 }
 return policy.finish()
}
// Legacy callers cannot apply a per-role veto. Unknown or unrepresentable must stay refused.
export const settingsFor=(home,config,project,cwd)=>{
 const p=scan(home,config,project,cwd,bad);if(p.veto.length)bad();return p.settings
}
export function argsFor(t,config,settings){
 const names=fixedRoleTools(t.role)
 const {scope,deliverable,acceptance}=t.details
 const instruction=t.role==='builder'?'Use submit_delivery exactly once to submit a JSON object as a string. Do not claim inspection.':
  'Use read_approved with SHA-256 '+t.sha+' first. Recompute the result from the file, then record_verdict with that same SHA, vote and a brief independent reason. Do not invent a read.'
 return ['--restricted','--disable-slash-commands','--no-chrome','--strict-mcp-config','--mcp-config',config,'--settings',JSON.stringify(settings),'--permission-mode','default','--tools','','--allowedTools',...names,'--session-id',t.session,
  ...(t.model.model==='default'?[]:['--model',t.model.model]),...(t.model.effort==='default'?[]:['--effort',t.model.effort]),'--system-prompt',
  [instruction,'Only the fixed file is in scope. Do not delegate, seek extra access, or change account settings.',t.contract,'Scope: '+scope,'Delivery: '+deliverable,'Acceptance: '+acceptance].join('\n')]
}

// No path or instruction is accepted from the renderer. Read only complete, bounded local documents
// after checking operational settings. Unsupported configurations never get a partial rule snapshot.
const snapshots=new WeakMap(),permits=new WeakMap()
const digest=value=>createHash('sha256').update(value).digest('hex')
const sidOK=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x)
const stopped=reason=>{const e=Error('policy');e.reason=reason;throw e}
const meta=s=>[s.dev,s.ino,s.ctimeNs,s.mtimeNs,s.size,s.mode,s.uid,s.nlink].join(':')
const maxRule=12*1024,maxCombined=16*1024
export function assertNoManagedClaudePolicy(home){
   for(const p of ['/Library/Application Support/ClaudeCode/CLAUDE.md','/Library/Application Support/ClaudeCode/.claude/rules','/Library/Application Support/ClaudeCode/managed-settings.json','/Library/Application Support/ClaudeCode/managed-settings.d','/Library/Application Support/ClaudeCode/managed-mcp.json','/Library/Managed Preferences/com.anthropic.claudecode.plist',path.join('/Library/Managed Preferences',os.userInfo().username,'com.anthropic.claudecode.plist'),path.join(home,'Library/Preferences/com.anthropic.claudecode.plist')]){
    if(fs.lstatSync(p,{throwIfNoEntry:false}))stopped('managed')
   }
}
function ruleMetadata(p){
 const before=fs.lstatSync(p,{bigint:true})
 if(!before.isFile()||before.nlink!==1n||before.size>BigInt(maxRule)||Number(before.uid)!==process.getuid()||
    (Number(before.mode)&0o022)||fs.realpathSync(p)!==p)stopped('source')
 return before
}
function readRule(p){
 const before=ruleMetadata(p),fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NONBLOCK|fs.constants.O_NOFOLLOW)
 try{
  const witness=meta(before);if(meta(fs.fstatSync(fd,{bigint:true}))!==witness)stopped('changed')
  const bytes=Buffer.alloc(Number(before.size));if(fs.readSync(fd,bytes,0,bytes.length,0)!==bytes.length||
    meta(fs.fstatSync(fd,{bigint:true}))!==witness||meta(fs.lstatSync(p,{bigint:true}))!==witness||fs.realpathSync(p)!==p)stopped('changed')
  let text;try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes).replaceAll('\r\n','\n')}catch{stopped('source')}
  // No includes, scoped frontmatter, active/hidden markup or terminal controls. Unknown is not
  // discarded. A human still sees every outbound character; this is not a secrets classifier.
  if(!text.trim()||/[\x00-\x09\x0b-\x1f\x7f-\x9f\p{Cf}\p{Zl}\p{Zp}]/u.test(text)||
    /@|\]\s*[\[(]|(?:^|\n)\s*(?:---|\[[^\]\n]+\]:|<|\x60\x60\x60|~~~)|<!--|https?:\/\/|file:\/\/|BEGIN [A-Z ]*PRIVATE KEY/i.test(text)||
    text.split('\n').length>160||text.split('\n').some(l=>Buffer.byteLength(l)>700))stopped('unsupported-text')
  return {text,hash:digest(bytes),witness,size:bytes.length}
 }finally{fs.closeSync(fd)}
}
function discoverRolePolicy(home,config,project,cwd){
 const allowed=new Map(),found=new Set()
 function allow(file,label){const prev=allowed.get(file);if(prev&&prev!==label)stopped('ambiguous');allowed.set(file,label)}
 for(const [dir,tag] of [[path.join(home,'.claude'),'user'],...(config===path.join(home,'.claude')?[]:[[config,'profile']])]){
  for(const n of ['CLAUDE.md','CLAUDE.local.md'])allow(path.join(dir,n),tag+'/'+n)
 }
 for(const n of ['CLAUDE.md','.claude/CLAUDE.md','CLAUDE.local.md','.claude/CLAUDE.local.md'])allow(path.join(project,n),'project/'+n)
 const runtime=scan(home,config,project,cwd,p=>{if(!allowed.has(p))stopped('ancestor');found.add(p)})
 return {allowed,found,runtime}
}
// Desktop preview: both roles must be feasible before offering the first. No rule body is
// opened during passive disclosure. Never surface personal hook/deny strings to the renderer.
export function previewRolePolicies(home,config,project,cwd,readRules){
 const {allowed,found,runtime}=discoverRolePolicy(home,config,project,cwd)
 for(const role of ['builder','inspector'])assertRuntimeRole(runtime,role)
 const required=[...fixedRoleTools('builder'),...fixedRoleTools('inspector')]
 for(const rule of runtime.settings.permissions.deny){
  if(rule==='*'||rule==='mcp__handoff'||rule==='mcp__handoff__*'||required.includes(rule))stopped('veto-deny')
  // Non-file native tools and exact, disjoint MCP names cannot match the fixed tools.
  // Do not attempt to interpret a wildcard, qualifier or unknown tool grammar as a safe permit.
  if(/^(?:Bash|Read|Write|Edit|Glob|Grep|Agent|WebFetch|WebSearch)(?:\([^\r\n]*\))?$/.test(rule))continue
  if(/^mcp__[A-Za-z0-9_-]+__[A-Za-z0-9_-]+$/.test(rule))continue
  stopped('unknown-deny')
 }
 let total=0
 for(const p of allowed.keys())if(found.has(p)){
  total+=Number(ruleMetadata(p).size);if(total>maxCombined)stopped('limit')
 }
 if(readRules===true)for(const p of found)readRule(p)
 return found.size&&readRules!==true?'rules':'ready'
}
export function inspectRolePolicy(home,config,project,cwd,role){
 const {allowed,found,runtime}=discoverRolePolicy(home,config,project,cwd),sources=[]
 // Adjudicate before opening private instructions, inspecting auth or granting either tool.
 if(role!==undefined)assertRuntimeRole(runtime,role)
 const settings=runtime.settings
 let total=0
 for(const [p,scope] of allowed)if(found.has(p)){
  const src=readRule(p);total+=src.size;if(total>maxCombined)stopped('limit')
  sources.push({...src,scope})
 }
 const key=Object.freeze({}),stamp=digest(JSON.stringify(['claude.fixed.rules.v1',settings,sources.map(x=>[x.scope,x.hash]),...(runtime.veto.length?[runtime.veto]:[])]))
 snapshots.set(key,{sources,settings,runtime,stamp,physical:digest(JSON.stringify(sources.map(x=>x.witness)))})
 return key
}
const state=s=>snapshots.get(s)??bad()
export const rulePreview=s=>state(s).sources.map(({scope,text})=>({scope,text}))
export const runtimePreview=s=>({fixedVetos:state(s).runtime.veto.length,language:state(s).settings.language})
export function ruleConsent(s,sid){
 if(!sidOK(sid))bad()
 const a=state(s);return a.sources.length||a.runtime.veto.length||a.settings.language?'START '+digest(JSON.stringify(['consent.v1',sid,a.stamp])).slice(0,12):'START'
}
export function confirmRolePolicy(shown,current,sid,input){
 const a=state(shown),b=state(current)
 if(a.stamp!==b.stamp||a.physical!==b.physical)stopped('changed')
 if(input!==ruleConsent(shown,sid))stopped('unconfirmed')
 const key=Object.freeze({});permits.set(key,{sid,approved:current,used:false});return key
}
export function verifyRolePolicy(permit,current){
 const {approved}=permits.get(permit)??bad(),a=state(approved),b=state(current)
 if(a.stamp!==b.stamp||a.physical!==b.physical)stopped('changed')
}
export function boundPrincipal(account,permit){
 if(typeof account!=='string'||!/^[a-f0-9]{64}$/.test(account))bad()
 const {approved}=permits.get(permit)??bad()
 // The ledger already requires equality across the two independently claimed roles. Store only a
 // domain-separated account+policy commitment, never the rule text, source paths or prompt file.
 return digest(JSON.stringify(['claude.fixed.account-policy.v1',account,state(approved).stamp]))
}
export function checkedRoleArgs(t,config,permit,scratch){
 const grant=permits.get(permit)??bad()
 if(t.session!==grant.sid||grant.used)stopped('unconfirmed')
 const a=state(grant.approved);assertRuntimeRole(a.runtime,t.role)
 const args=argsFor(t,config,a.settings)
 grant.used=true;if(!a.sources.length)return args
 const dir=fs.lstatSync(scratch)
 if(!dir.isDirectory()||fs.realpathSync(scratch)!==scratch||dir.uid!==process.getuid()||(dir.mode&0o077))bad()
 const base=args.pop();if(args.pop()!=='--system-prompt')bad()
 const file=path.join(scratch,'reviewed-role-prompt.txt')
 const bundle=a.sources.map(x=>'['+x.scope+']\n'+x.text).join('\n\n')
 const payload=base+'\n\nAdditional operator-reviewed instructions. They do not grant tools, files, delegation, provider changes or spending.\n'+bundle+'\n\nThe fixed role, single-file boundaries and required human review remain mandatory.\n'
 const fd=fs.openSync(file,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600)
 try{fs.writeFileSync(fd,payload);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
 return [...args,'--system-prompt-file',file]
}
