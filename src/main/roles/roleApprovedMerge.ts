// Host-only, human-gated FAST-FORWARD of a verified local role candidate. Not an MCP tool.
// No shell, arbitrary regression command, automatic stash/rollback, network or push.
import {gitExecCode} from '../git/gitExec.ts'
import fs from 'node:fs'
import path from 'node:path'
type Candidate={root:string;branch:string;target:string;before:string;candidate:string}
import type {RoleMergeResult,RoleMergeReview} from '../../shared/roleAccessSummary.ts'
export function reviewEvidence(value:unknown):string|null{
 if(typeof value!=='string'||value.length>280||/[\u0000-\u001f\u007f]/u.test(value))return null
 return value.trim()||null
}
// Record a human test result against the SAME approved main and commit; this path never writes to Git.
export async function recordRoleRegression(root:string,r:RoleMergeReview,status:unknown,note:unknown,current:()=>boolean):Promise<RoleMergeReview|null>{
 const post=reviewEvidence(note);if(!post||r.state!=='pending'||(status!=='passed'&&status!=='failed')||!current())return null
 try{if(await git(root,['symbolic-ref','--short','HEAD'])!==r.target||await git(root,['rev-parse','HEAD'])!==r.candidate||!current())return null}catch{return null}
 return {...r,state:status,post}
}
const active=new Set<string>()
async function git(root:string,args:string[]):Promise<string>{
 const r=await gitExecCode(root,['-c','merge.autoStash=false','-c','submodule.recurse=false',...args],{timeoutMs:20_000})
 if(r.code!==0)throw Error('git check failed');return r.stdout.trim()
}
async function inspect(root:string,branch:string):Promise<Candidate>{
 if(!/^eas\/[a-z][a-z0-9-]{0,65}\/[a-z0-9]{6}$/.test(branch))throw Error('branch')
 if(fs.realpathSync(await git(root,['rev-parse','--show-toplevel']))!==root)throw Error('root')
 const target=await git(root,['symbolic-ref','--short','HEAD'])
 let primary:string
 try{primary=(await git(root,['symbolic-ref','refs/remotes/origin/HEAD'])).replace(/^refs\/remotes\/origin\//,'')}catch{
  // Do not guess if both (or neither) conventional main branches exist.
  const known=(await git(root,['for-each-ref','--format=%(refname:short)','refs/heads/main','refs/heads/master'])).split('\n')
  if(known.length!==1||!['main','master'].includes(known[0]))throw Error('default')
  primary=known[0]
 }
 if(!target||target!==primary||target===branch)throw Error('target')
 const gitdir=await git(root,['rev-parse','--absolute-git-dir'])
 for(const mark of ['MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-apply','rebase-merge','sequencer','BISECT_LOG','index.lock'])if(fs.existsSync(path.join(gitdir,mark)))throw Error('in-progress')
 if(await git(root,['status','--porcelain=v1','--untracked-files=all','--ignore-submodules=none']))throw Error('dirty')
 const before=await git(root,['rev-parse','--verify','HEAD^{commit}']),candidate=await git(root,['rev-parse','--verify','refs/heads/'+branch+'^{commit}'])
 if(!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(candidate)||before===candidate)throw Error('candidate')
 await git(root,['merge-base','--is-ancestor',before,candidate])
 return {root,branch,target,before,candidate}
}
export async function approveRoleFastForward(o:{root:string;branch:unknown;current:()=>boolean;confirm:(c:Candidate)=>Promise<boolean>}):Promise<RoleMergeResult>{
 if(typeof o.branch!=='string'||!o.current())return {status:'unavailable'}
 let root:string;try{root=fs.realpathSync(o.root)}catch{return {status:'unavailable'}}
 if(active.has(root))return {status:'unavailable'};active.add(root)
 try{
  let c:Candidate;try{c=await inspect(root,o.branch)}catch{return {status:'unsafe'}}
  if(!o.current())return {status:'unavailable'}
  if(!await o.confirm(c))return {status:'cancelled'}
  let again:Candidate;try{again=await inspect(root,o.branch)}catch{return {status:'changed'}}
  if(!o.current()||again.before!==c.before||again.candidate!==c.candidate||again.target!==c.target)return {status:'changed'}
  try{await git(root,['merge','--ff-only','--no-autostash','--no-overwrite-ignore','--no-edit','--',c.candidate])
   if(await git(root,['rev-parse','HEAD'])!==c.candidate||await git(root,['symbolic-ref','--short','HEAD'])!==c.target)throw Error('post-check')
   return {status:'merged',before:c.before,candidate:c.candidate}
  }catch{return {status:'failed',before:c.before,candidate:c.candidate}}
 }finally{active.delete(root)}
}
