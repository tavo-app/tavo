// Private, local-only adapter. No renderer IPC, model, shell, account environment or project-supplied
// executable. The approved host adapter owns the program bytes, plan, queue and live grant.
// Darwin only: do not fall back to chmod, CLI flags, or merely changing the cwd on other systems.
import fs from 'node:fs'
import path from 'node:path'
import { runCodeSandboxChild } from './relayCodeSandbox.ts'
import { pinCodeScratch } from './relayCodeScratch.ts'
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { FILL_TASK_COST, type AdmitTask } from '../wiki/indexJob.ts'
import { safeArtifactNames, RELAY_ARTIFACT_LIMITS } from './relayArtifacts.ts'
import type { RelayCommand } from './relayFlow.ts'
import { ownsRelayCodeRun, type RelayStartGrant } from './relayStartApproval.ts'
import type { RelaySessionLease } from './relayExecution.ts'
import { createRelayProcessLease, type RelayProcessLeaseOptions } from './relayProcessLease.ts'
import { isRelayCodeTree, type inspectRelayCodeBase, createRelayCodeTree } from './relayCodeTree.ts'

import {createLeaseWorkProbe} from './relayWorkProbe.ts'
type Plan = Awaited<ReturnType<typeof inspectRelayCodeBase>>
type Tree = Awaited<ReturnType<typeof createRelayCodeTree>>
type Program = {node:string; source:string; sha256:string}
interface CodeHost {
  plan:Plan
  work:ReturnType<typeof createLeaseWorkProbe>
  grant:RelayStartGrant
  getBuilderTree(signal:AbortSignal):Promise<Tree>
  scratchRoot:string
  program:Program
  live():boolean
  admit:AdmitTask
  onSpawn?(role:RelayCommand['role'],pid:number):void
}
const fail=():never=>{throw Error('Code worker unavailable')}
const hash=(v:Uint8Array|string)=>createHash('sha256').update(v).digest('hex')
const brief=(s:unknown):s is string=>typeof s==='string' && !!s.trim() && s===s.trim() &&
  s.length<=400 && s.split('\n').length<=3 && !/[\0-\x08\x0b-\x1f\x7f]/.test(s)
const digest=(s:unknown):s is string=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s)
export function expandReviewedCode(cmd:RelayCommand,names:readonly string[]):{name:string;bytes:Buffer}[] {
  const d=cmd.delivery, pin=d?.pin, files=d?.files
  if(cmd.role!=='inspector'||!d||!pin||!brief(d.text)||d.sha256!==hash(d.text)||!isDeepStrictEqual(pin.scope,cmd.scope)||
    cmd.batchId!==cmd.scope.runId||pin.batchId!==cmd.batchId||!pin.taskId||pin.taskId===cmd.taskId||!pin.deliveryId||
    !Number.isSafeInteger(pin.deliverySeq)||pin.deliverySeq<1||!safeArtifactNames(names)||!Array.isArray(files)||files.length!==names.length)return fail()
  let total=0
  return files.map((f,i)=>{
    if(!f || f.name!==names[i] || !Number.isSafeInteger(f.size) || f.size<0 || f.size>RELAY_ARTIFACT_LIMITS.perFile ||
      (total+=f.size)>RELAY_ARTIFACT_LIMITS.total || !digest(f.sha256) || typeof f.base64!=='string' ||
      f.base64.length!==4*Math.ceil(f.size/3))return fail()
    const bytes=Buffer.from(f.base64,'base64')
    if(bytes.length!==f.size||bytes.toString('base64')!==f.base64||hash(bytes)!==f.sha256)return fail()
    return {name:f.name,bytes}
  })
}
function canonical(p:string){
  if(typeof p!=='string'||!path.isAbsolute(p)||/[\x00-\x1f\x7f]/.test(p)||fs.realpathSync(p)!==p)return fail()
  return p
}
function under(dir:string,p:string){const rel=path.relative(dir,p);return rel===''||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel))}
function loadProgram(p:Program):Buffer {
  canonical(p.node);canonical(p.source)
  if(!digest(p.sha256)||!fs.statSync(p.node).isFile()||!fs.statSync(p.source).isFile())return fail()
  const fd=fs.openSync(p.source,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)
  try {
    const st=fs.fstatSync(fd)
    if(!st.isFile()||st.size<1||st.size>128*1024)return fail()
    const b=Buffer.alloc(st.size)
    if(fs.readSync(fd,b,0,b.length,0)!==b.length||hash(b)!==p.sha256)return fail()
    return b
  }finally{fs.closeSync(fd)}
}
function approvedScope(g:RelayStartGrant,plan:Plan,p:Program){
  const facts=g.facts, binding=facts.codeDelivery
  return !!binding && !('protocol' in binding) && facts.projectRoot===plan.projectRoot && binding.baseCommit===plan.baseCommit &&
    isDeepStrictEqual(binding.files,plan.files) && binding.node===p.node && binding.programSha256===p.sha256 &&
    facts.workers.every(w=>w.limitUsd===0)
}
// The only caller is the native lease factory below. In particular a public run ID, grant-shaped
// JSON value, or changed binary/manifest can't be used as a process capability.
async function runRelayCodeWorker(raw:RelayCommand,owner:AbortSignal,h:CodeHost):Promise<{text:string;costUsd:0}> {
  const cmd=structuredClone(raw),{plan}=h,names=[...plan.files],program={...h.program}
  const authorized=()=>h.live()===true && ownsRelayCodeRun(h.grant,cmd.scope.runId,cmd.scope.parentId) &&
    approvedScope(h.grant,plan,program) && h.grant.facts.key.projectId===cmd.scope.projectId &&
    h.grant.facts.key.botId===cmd.scope.botId && h.grant.facts.proposal.revision===cmd.revision
  if(process.platform!=='darwin'||owner.aborted||!authorized()||cmd.batchId!==cmd.scope.runId||!safeArtifactNames(names)||
    (cmd.role!=='builder'&&cmd.role!=='inspector')||(cmd.role==='builder'&&cmd.delivery!==undefined))return fail()
  const files=cmd.role==='inspector'?expandReviewedCode(cmd,names):undefined
  const root=canonical(plan.projectRoot),scratch=pinCodeScratch(h.scratchRoot,root)
  const scriptBytes=loadProgram(program)
  return h.admit({id:'project-bot-code:'+randomUUID(),name:cmd.role,signal:owner,interactive:true,cost:FILL_TASK_COST,
    start:async(taskSignal)=>{
      const signal=AbortSignal.any([owner,taskSignal])
      const check=()=>{if(signal.aborted||!authorized())return fail()}
      async function run(){
        check()
        const job=scratch.create()
        try {
          const runner=job.writeProgram(scriptBytes)
          let cwd:string,direct:Tree|undefined
          if(files){
            cwd=job.writeSnapshot(files)
          }else{
            const tree=await h.getBuilderTree(signal)
            check()
            if(!isRelayCodeTree(plan,tree)||tree.baseCommit!==plan.baseCommit||!await tree.claimBuilderStart())return fail()
            direct=tree;cwd=canonical(tree.root)
            if(cwd===root||!under(root,cwd))return fail()
          }
          const paths=names.map(n=>canonical(path.join(cwd,n)))
          if(paths.some(f=>{const st=fs.lstatSync(f);return !st.isFile()||st.nlink!==1}))return fail()
          check()
          if(!job.check())return fail()
          h.work.issue(cmd)
          const result=await runCodeSandboxChild(program.node,runner,cwd,paths,files?[]:paths,JSON.stringify({role:cmd.role,names,scope:cmd.scope,
            revision:cmd.revision,taskId:cmd.taskId,...(files?{deliveryText:cmd.delivery!.text}:{})}),signal,pid=>{h.work.started(cmd,cwd,direct);h.onSpawn?.(cmd.role,pid)})
          check();if(!job.check())return fail();return result
        } finally {job.dispose()}
      }
      const result=run()
      return {result,completed:result.then(()=>{},()=>{})}
    }})
}


type CodeLeasePorts = Pick<RelayProcessLeaseOptions,'key'|'proposal'|'parent'|'runId'|'review'|'post'> &
  Pick<CodeHost,'program'|'plan'|'scratchRoot'|'grant'|'onSpawn'> & {
    admitTask:AdmitTask
    /** Native observation only (e.g. retain the owned tree for its user). Never accept a path back. */
    onBuilderTree?(tree:Tree):void
  }

/** Connect an already claimed native grant to the bounded, offline workspace capability.
 * Creating/reading a proposal does not create a worktree, start a process, or enroll a provider.
 * This is not a provider adapter for the default developer/QA roles. */
export function createRelayCodeLease(o:CodeLeasePorts):RelaySessionLease {
  const {key,proposal,parent,runId,plan,grant,scratchRoot}=o, program=Object.freeze({...o.program})
  const live=()=>parent.live() && ownsRelayCodeRun(grant,runId,parent.parentId)
  if(!live() || !isDeepStrictEqual(key,grant.facts.key) || !isDeepStrictEqual(proposal,grant.facts.proposal) ||
    !approvedScope(grant,plan,program))return fail()
  const work=createLeaseWorkProbe(plan,scratchRoot)
  let tree:Tree|undefined, requested=false
  const lease=createRelayProcessLease({currentAttempt:work.valid,beforeDecision:work.deciding,key,proposal,parent,runId,limitUsd:{builder:0,inspector:0},admit:live,
    post:o.post,review:o.review,
    artifactHandoff:{names:plan.files,async capture(cmd,signal){
      if(!tree || cmd.role!=='builder' || !live() || signal.aborted)return fail()
      const files=await work.capture(cmd,tree)
      if(!live()||signal.aborted)return fail()
      return files
    }},
    perform:(cmd,signal)=>runRelayCodeWorker(cmd,signal,{grant,plan,scratchRoot,program,work,live,admit:o.admitTask,onSpawn:o.onSpawn,
      async getBuilderTree(taskSignal){
        if(requested||taskSignal.aborted||!live())return fail()
        requested=true
        // Recheck the immutable commit and capability during creation. A late builder never starts.
        tree=await createRelayCodeTree(plan,{live:()=>live()&&!taskSignal.aborted})
        if(taskSignal.aborted||!live())return fail()
        work.tree(cmd,tree);o.onBuilderTree?.(tree)
        return tree
      }})
  })
  // Projection comes from the same frozen plan and code grant that authorize the transport.
  return {...lease,work:work.port,codeScope:{baseCommit:plan.baseCommit,files:[...plan.files]}}
}
