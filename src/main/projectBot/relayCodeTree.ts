// Private native workspace for the bounded code relay, not an IPC path picker.
// First slice: macOS system Git, a primary non-bare repository, and small, already-tracked
// regular files. A caller supplies a verified project and a live native grant. No branch, reset
// of the user's tree, automatic cleanup of a dirty tree, or fallback to a shared workspace.
import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { roleWorktreeName } from '../../shared/roleWorktree.ts'
import { WORKTREE_DIR } from '../../shared/teamWorktree.ts'
import { GIT_SAFE } from '../git/gitSafe.ts'
import { RELAY_ARTIFACT_LIMITS as limits, RELAY_CLAUDE_TEXT as textLimit, safeArtifactNames, type RelayArtifactCapture } from './relayArtifacts.ts'

import {makeWorkDiff} from './relayWorkDiff.ts'
export interface RelayCodeBase {
  readonly projectRoot: string
  readonly projectIdentity: string
  readonly baseCommit: string
  readonly files: readonly string[]
}
export interface RelayCodeTree {
  readonly root: string
  readonly baseCommit: string
  check(): Promise<boolean>
  /** Consume this checkout's sole builder start; reject an already-edited/stale baseline. */
  claimBuilderStart(): Promise<boolean>
  /** Sole approved UTF-8 blob for an isolated read-only file view. */
  readTextBase(signal:AbortSignal):Promise<Buffer>
  /** A single, exact text change chosen by the worker. Path is *not* an input.
   * Writes the initially approved, still-pristine inode, never by copying/renaming a temp file. */
  applyTextReplacement(patch:{before:string;after:string},signal:AbortSignal):Promise<void>
  /** Native caller waits for its owned builder and any writable descendants to exit first. */
  /** Metadata and a limited in-memory preview of the exact capture; never reopen the tree for review. */
  sealedChanges():ReturnType<typeof makeWorkDiff>|undefined
  capture(): Promise<RelayArtifactCapture['files']>
}

const exec = promisify(execFile)
const refuse = (): never => { throw new Error('Code workspace unavailable or changed') }
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const id = (st: fs.BigIntStats) => st.dev + ':' + st.ino
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const cleanPath = (s:string) => path.isAbsolute(s) && s === path.resolve(s) && s.length<4096 && !/[\u0000-\u001f\u007f]/.test(s)
const present = (p:string) => fs.lstatSync(p,{throwIfNoEntry:false})!==undefined
function dirId(p:string):string {
  const s=fs.lstatSync(p,{bigint:true})
  if(!cleanPath(p)||fs.realpathSync.native(p)!==p||!s.isDirectory()||s.ino<=0n)return refuse()
  return id(s)
}
function singleFile(p:string):fs.BigIntStats {
  const s=fs.lstatSync(p,{bigint:true})
  if(!s.isFile()||s.nlink!==1n||s.ino<=0n||fs.realpathSync.native(p)!==p)return refuse()
  return s
}
// Do not run Apple's developer-tool selector stub (it can write an xcrun cache or open UI).
// Resolve only an installed system Developer Git; no PATH lookup or project executable.
function appleGit(requested:string):string {
  if(process.platform!=='darwin')return refuse()
  const trusted=['/Library/Developer/CommandLineTools/usr/bin/git','/Applications/Xcode.app/Contents/Developer/usr/bin/git']
  let g=requested
  if(g==='/usr/bin/git') {
    const selected='/private/var/db/xcode_select_link'
    g=present(selected)?path.join(fs.realpathSync(selected),'usr/bin/git'):trusted[0]
  }
  if(!trusted.includes(g)||fs.realpathSync(g)!==g)return refuse()
  const s=fs.statSync(g)
  if(!s.isFile()||s.uid!==0||(s.mode&0o022)!==0)return refuse()
  fs.accessSync(g,fs.constants.X_OK);return g
}
/** Resolve an installed Developer Git without invoking the interactive xcrun selector. */
export const systemRelayGit=()=>appleGit('/usr/bin/git')
interface NativeBase {git:string; root:string; gitIdentity:string; rootIdentity:string; config:string; approvedBlobs: Map<string,string>}
const plans=new WeakMap<RelayCodeBase,NativeBase>(), trees=new WeakMap<RelayCodeTree,RelayCodeBase>()
export function isRelayCodeTree(plan:RelayCodeBase,tree:RelayCodeTree):boolean {
  return plans.has(plan)&&trees.get(tree)===plan
}

const q=JSON.stringify
async function git(b:NativeBase,args:readonly string[],writes?:{tree:string; admin:string}):Promise<string> {
  // Unlike ordinary team:worktreeAdd this operation has an immutable commit, and must not run
  // repo hooks/filters or write unrelated Git metadata. A policy failure never falls back.
  const root=b.root, admin=path.join(root,'.git','worktrees')
  const policy='(version 1)(allow default)(deny network*)(deny process-exec*)'+
    '(allow process-exec* (literal '+q(b.git)+'))(deny file-read-data)'+
    '(allow file-read-data (literal "/") (subpath "/System") (subpath "/usr") (subpath "/dev")'+
    ' (subpath "/Library/Developer/CommandLineTools") (subpath "/Applications/Xcode.app/Contents/Developer") (subpath '+q(root)+'))'+
    '(deny file-write*)(allow file-write-data (literal "/dev/null"))'+
    (writes?'(allow file-write* (literal '+q(admin)+') (subpath '+q(writes.admin)+') (subpath '+q(writes.tree)+'))':'')
  const env={PATH:'/usr/bin:/bin',HOME:'/var/empty',LC_ALL:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',
    GIT_ATTR_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0',GIT_ALLOW_PROTOCOL:'',GIT_NO_LAZY_FETCH:'1',
    GIT_OPTIONAL_LOCKS:'0',GIT_NO_REPLACE_OBJECTS:'1',GIT_LITERAL_PATHSPECS:'1'}
  // stderr can include repository config or absolute paths: never forward it to the caller.
  try{
    const {stdout}=await exec('/usr/bin/sandbox-exec',['-p',policy,b.git,...GIT_SAFE,'-c','core.hooksPath=/dev/null',
      '-c','submodule.recurse=false','-c','checkout.workers=1','-c','gc.auto=0',...args],{cwd:'/',env,
      encoding:'utf8',timeout:30_000,killSignal:'SIGKILL',maxBuffer:256*1024})
    return stdout
  }catch{return refuse()}
}
// Node does not expose mkdirat on Darwin. Constrain the *resolved* kernel destination
// as well as checking the lexical path; a swapped directory or symlink must not create
// even an empty directory outside the approved root. mkdir without -p is exclusive.
async function privateDirectory(p:string) {
  const policy='(version 1)(allow default)(deny network*)(deny process-exec*)'+
    '(allow process-exec* (literal "/bin/mkdir"))(deny file-write*)'+
    '(allow file-write* (literal '+q(p)+'))(allow file-write-data (literal "/dev/null"))'
  try{
    await exec('/usr/bin/sandbox-exec',['-p',policy,'/bin/mkdir','-m','0700',p],{
      cwd:'/',env:{PATH:'/usr/bin:/bin',LC_ALL:'C',HOME:'/var/empty'},timeout:5000,killSignal:'SIGKILL'})
  }catch{return refuse()}
}
function configStamp(root:string) {
  const p=path.join(root,'.git/config'), st=singleFile(p)
  if(st.size>131072n)return refuse()
  return id(st)+':'+sha(readRegular(p,131072))
}
const safeConfigKey = /^(?:core\.(?:repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode)|extensions\.objectformat|user\.(?:name|email)|remote\.[a-z0-9_-]+\.(?:url|fetch|pushurl)|branch\.[^\n]+\.(?:remote|merge))$/i
function localIdentity(b:NativeBase):boolean {
  if(dirId(b.root)!==b.rootIdentity||dirId(path.join(b.root,'.git'))!==b.gitIdentity||configStamp(b.root)!==b.config)return false
  return !['commondir','config.worktree','objects/info/alternates','objects/info/http-alternates'].some(s=>present(path.join(b.root,'.git',s)))
}
async function baseHead(b:NativeBase):Promise<string> {
  if(!localIdentity(b))return refuse()
  const text=await git(b,['-C',b.root,'rev-parse','--show-toplevel','--absolute-git-dir','--verify','HEAD^{commit}'])
  const [root,meta,commit,...rest]=text.trimEnd().split('\n')
  if(root!==b.root||meta!==path.join(root,'.git')||!oid.test(commit??'')||rest.length||!localIdentity(b))return refuse()
  return commit
}
export async function inspectRelayCodeBase(input:{git:string;projectRoot:string;files:readonly string[]}):Promise<RelayCodeBase> {
  if(!safeArtifactNames(input.files))return refuse()
  const files=Object.freeze([...input.files]),root=input.projectRoot, meta=path.join(root,'.git')
  const b:NativeBase={git:appleGit(input.git),root,rootIdentity:dirId(root),gitIdentity:dirId(meta),config:configStamp(root),approvedBlobs:new Map()}
  // Local includes, filters, promisor remotes, worktree overrides, etc. require a different
  // reviewed adapter. Never parse or disclose configuration values such as a private remote URL.
  const keys=await git(b,['config','--no-includes','--file',path.join(meta,'config'),'--name-only','--null','--list'])
  if(!keys.endsWith('\0')||!keys.slice(0,-1).split('\0').every(k=>safeConfigKey.test(k)))return refuse()
  const baseCommit=await baseHead(b)
  // Git must populate the entire checkout, not only the promised files. Count bytes per
  // path, not per distinct blob (many paths can reference one tiny compressed object).
  // Fixed-format records do not contain file names or config text; maxBuffer/timeout
  // errors in git() are refusals, never a partial manifest. No submodules/special entries.
  const inventory=await git(b,['-C',root,'ls-tree','-trz','--format=%(objectmode) %(objecttype) %(objectsize)',baseCommit])
  if(!inventory.endsWith('\0'))return refuse()
  const entries=inventory.slice(0,-1).split('\0')
  if(entries.length>10_000)return refuse()
  let checkoutBytes=0
  for(const line of entries){
    if(line==='040000 tree -')continue
    const m=/^(?:100644|100755) blob (\d+)$/.exec(line)
    if(!m||(checkoutBytes+=Number(m[1]))>128*1024*1024)return refuse()
  }
  if(await git(b,['-C',root,'ls-tree','-z',baseCommit,'--',WORKTREE_DIR]))return refuse()
  const records=(await git(b,['-C',root,'ls-tree','-rz',baseCommit,'--',...files])).split('\0').filter(Boolean)
  for(const record of records){
    const m=/^(?:100644|100755) blob ([a-f0-9]{40,64})\t(.+)$/u.exec(record)
    if(!m||!oid.test(m[1])||b.approvedBlobs.has(m[2]))return refuse()
    b.approvedBlobs.set(m[2],m[1])
  }
  if(b.approvedBlobs.size!==files.length||files.some(s=>!b.approvedBlobs.has(s))||!localIdentity(b))return refuse()
  const p=Object.freeze({projectRoot:root,baseCommit,files,projectIdentity:b.rootIdentity})
  plans.set(p,b);return p
}
// Darwin's F_GETPATH-friendly path walk O_NOFOLLOW_ANY (sys/fcntl.h); unlike O_NOFOLLOW
// it also refuses symlinks in intermediate directories. Never attempt this on another OS.
const O_NOFOLLOW_ANY=0x20000000
function readRegular(p:string,max:number):Buffer {
  const before=singleFile(p)
  if(before.size>BigInt(max))return refuse()
  const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NONBLOCK|O_NOFOLLOW_ANY)
  try {
    const stamp=(s:fs.BigIntStats)=>[id(s),s.size,s.nlink,s.mode,s.mtimeNs,s.ctimeNs].join(':')
    if(stamp(before)!==stamp(fs.fstatSync(fd,{bigint:true})))return refuse()
    const bytes=Buffer.alloc(Number(before.size))
    for(let at=0;at<bytes.length;){const n=fs.readSync(fd,bytes,at,bytes.length-at,null);if(!n)return refuse();at+=n}
    if(stamp(before)!==stamp(fs.fstatSync(fd,{bigint:true}))||stamp(before)!==stamp(singleFile(p)))return refuse()
    return bytes
  } finally {fs.closeSync(fd)}
}
// Coalesce only creation of the shared .worktrees container by this host. Per-writer
// destinations stay exclusively reserved; another process or any failed mkdir still fails closed.
const parentCreates=new Map<string,Promise<void>>()
async function prepareContainer(p:string){
 const pending=parentCreates.get(p);if(pending)return pending
 if(present(p))return
 const make=privateDirectory(p);parentCreates.set(p,make)
 try{await make}finally{if(parentCreates.get(p)===make)parentCreates.delete(p)}
}
export async function createRelayCodeTree(plan:RelayCodeBase,owner:{live():boolean}):Promise<RelayCodeTree> {
  const b=plans.get(plan);if(!b||owner.live()!==true)return refuse()
  const valid=async()=>owner.live()===true&&await baseHead(b)===plan.baseCommit&&owner.live()===true
  if(!await valid())return refuse()
  const parent=path.join(b.root,WORKTREE_DIR)
  await prepareContainer(parent)
  const parentId=dirId(parent), rel=roleWorktreeName('builder',randomBytes(3).toString('hex'))!
  const root=path.join(b.root,rel),common=path.join(b.root,'.git'),admins=path.join(common,'worktrees'),admin=path.join(admins,path.basename(root))
  if(present(admins))dirId(admins)
  if(present(admin)||!owner.live())return refuse()
  // Exclusive reservation; do not delete any earlier/unknown destination or reuse a name on failure.
  await privateDirectory(root);const rootId=dirId(root)
  if(dirId(parent)!==parentId||!await valid())return refuse()
  await git(b,['-C',b.root,'worktree','add','--detach',root,plan.baseCommit],{tree:root,admin})
  const adminId=dirId(admin),registration=path.join(root,'.git')
  const regMatches=()=>dirId(parent)===parentId&&dirId(root)===rootId&&dirId(admin)===adminId&&
    readRegular(registration,8192).toString().trimEnd()==='gitdir: '+admin&&
    readRegular(path.join(admin,'gitdir'),8192).toString().trimEnd()===registration&&
    readRegular(path.join(admin,'commondir'),128).toString().trim()==='../..'&&
    readRegular(path.join(admin,'HEAD'),256).toString().trim()===plan.baseCommit
  // Grant a write to these particular regular files, not to an unbounded directory or any
  // file a concurrent process later puts under the same name. The worker may edit in place.
  const initial=plan.files.map(f=>singleFile(path.join(root,f)))
  if(initial.some(st=>st.size>BigInt(limits.perFile))||initial.reduce((n,st)=>n+st.size,0n)>BigInt(limits.total))return refuse()
  // Checkout can transform bytes even without external filters (ident/eol). Do not grant a
  // start if the native blob the user approved isn't the content installed at the target.
  const original=new Map<string,Buffer>();let sealed:ReturnType<typeof makeWorkDiff>|undefined
  const pristine=(keep=false)=>plan.files.every(name=>{
    const bytes=readRegular(path.join(root,name),limits.perFile),expected=b.approvedBlobs.get(name)!
    if(keep)original.set(name,bytes)
    return createHash(expected.length===64?'sha256':'sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')===expected
  })
  const check=async()=>{
    try{return await valid()&&regMatches()&&plan.files.every((f,i)=>id(singleFile(path.join(root,f)))===id(initial[i]))&&owner.live()===true}
    catch{return false}
  }
  if(!await check()||!pristine())return refuse()
  let claimed=false,admitted=false,used=false,patchAttempted=false,expectedEdit:string|undefined
  const tree:RelayCodeTree=Object.freeze({root,baseCommit:plan.baseCommit,check,async claimBuilderStart(){
    if(claimed)return false
    claimed=true
    try{return admitted=await check()&&pristine(true)&&owner.live()===true}catch{return false}
  },async readTextBase(signal:AbortSignal){
    if(!admitted||used||patchAttempted||signal.aborted||plan.files.length!==1||!await check())return refuse()
    const name=plan.files[0],blob=b.approvedBlobs.get(name)!,bytes=readRegular(path.join(root,name),textLimit.bytes)
    if(!bytes.length||!Buffer.from(bytes.toString('utf8')).equals(bytes)||bytes.includes(0)||bytes.toString('utf8').split('\n').length>textLimit.lines||signal.aborted||!owner.live()||
      createHash(blob.length===64?'sha256':'sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')!==blob)return refuse()
    return bytes
  },async applyTextReplacement(raw:{before:string;after:string},signal:AbortSignal){
    if(!admitted||used||patchAttempted||signal.aborted||plan.files.length!==1)return refuse()
    patchAttempted=true
    if(!raw||Object.keys(raw).length!==2||!Object.hasOwn(raw,'before')||!Object.hasOwn(raw,'after'))return refuse()
    const {before,after}=raw
    const clean=(v:unknown):v is string=>typeof v==='string'&&Buffer.byteLength(v)<=textLimit.bytes&&
      !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v)&&Buffer.from(v,'utf8').toString('utf8')===v
    if(!clean(before)||!clean(after)||!before||before===after||!await check()||!pristine()||signal.aborted)return refuse()
    const label=plan.files[0],p=path.join(root,label),blob=b.approvedBlobs.get(label)!
    const base=readRegular(p,textLimit.bytes),src=base.toString('utf8'),at=src.indexOf(before)
    if(!clean(src)||!base.equals(Buffer.from(src))||at===-1||src.indexOf(before,at+1)!==-1||
      createHash(blob.length===64?'sha256':'sha1').update('blob '+base.length+'\0').update(base).digest('hex')!==blob)return refuse()
    const bytes=Buffer.from(src.slice(0,at)+after+src.slice(at+before.length))
    if(bytes.length>textLimit.bytes||bytes.toString('utf8').split('\n').length>textLimit.lines||signal.aborted||!owner.live())return refuse()
    const fd=fs.openSync(p,fs.constants.O_RDWR|O_NOFOLLOW_ANY|fs.constants.O_NONBLOCK)
    try{
      const st=fs.fstatSync(fd,{bigint:true}),same=singleFile(p),copy=Buffer.alloc(base.length)
      if(!st.isFile()||st.nlink!==1n||st.size!==BigInt(base.length)||id(st)!==id(initial[0])||
        id(st)!==id(same)||fs.readSync(fd,copy,0,copy.length,0)!==copy.length||!copy.equals(base)||
        fs.fstatSync(fd,{bigint:true}).ctimeNs!==st.ctimeNs||!owner.live()||signal.aborted)return refuse()
      if(fs.writeSync(fd,bytes,0,bytes.length,0)!==bytes.length)return refuse()
      fs.ftruncateSync(fd,bytes.length);fs.fsyncSync(fd)
    }finally{fs.closeSync(fd)}
    if(!await check()||!bytes.equals(readRegular(p,textLimit.bytes))||signal.aborted)return refuse()
    expectedEdit=sha(bytes)
  },sealedChanges(){return sealed?structuredClone(sealed):undefined},async capture(){
    if(patchAttempted&&!expectedEdit)return refuse()
    if(!admitted||used)return refuse()
    used=true
    if(!await check())return refuse()
    let size=0
    const files=plan.files.map(name=>{
      const bytes=readRegular(path.join(root,name),Math.min(limits.perFile,limits.total-size));size+=bytes.length
      const sha256=sha(bytes);if(expectedEdit&&sha256!==expectedEdit)return refuse()
      return {name,bytes,sha256}
    })
    if(!await check())return refuse()
    sealed=makeWorkDiff(plan.baseCommit,files.map(f=>({name:f.name,before:original.get(f.name)!,after:f.bytes})));original.clear()
    return files
  }})
  trees.set(tree,plan);return tree
}
