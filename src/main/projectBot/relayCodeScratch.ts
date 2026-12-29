// Host-only, private scratch for a bounded fixture. Refuse substituted directories/files and
// unknown contents; a doubtful job is left in place for its owner, never recursively removed.
// This is ownership hygiene, not a sandbox against arbitrary hostile processes of the same UID.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { RELAY_ARTIFACT_LIMITS as limits, safeArtifactNames } from './relayArtifacts.ts'

const fail=():never=>{throw Error('Code scratch unavailable or changed')}
const hash=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex')
const identity=(s:fs.BigIntStats)=>[s.dev,s.ino,s.birthtimeNs].join(':')
const privateDir=(s:fs.BigIntStats)=>s.isDirectory() && s.uid===BigInt(process.getuid?.()??-1) && (s.mode&0o077n)===0n
const ownFile=(s:fs.BigIntStats)=>s.isFile() && s.nlink===1n && s.uid===BigInt(process.getuid?.()??-1) && (s.mode&0o077n)===0n
const fileStamp=(s:fs.BigIntStats)=>[identity(s),s.mode,s.size,s.mtimeNs,s.ctimeNs].join(':')
function stat(p:string) {
  if(typeof p!=='string'||!path.isAbsolute(p)||p!==path.resolve(p)||/[\x00-\x1f\x7f]/.test(p)||fs.realpathSync.native(p)!==p)return fail()
  const s=fs.lstatSync(p,{bigint:true});if(s.ino<=0n)return fail()
  return s
}
function under(dir:string,p:string){const rel=path.relative(dir,p);return rel===''||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel))}
type Entry={path:string;kind:'dir';id:string}|{path:string;kind:'file';stamp:string;size:number;hash:string}
function fileMatches(file:Extract<Entry,{kind:'file'}>){
  const s=stat(file.path)
  if(!ownFile(s)||fileStamp(s)!==file.stamp||s.size!==BigInt(file.size))return false
  const fd=fs.openSync(file.path,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)
  try{
    if(fileStamp(fs.fstatSync(fd,{bigint:true}))!==file.stamp)return false
    const b=Buffer.alloc(file.size)
    return fs.readSync(fd,b,0,b.length,0)===b.length && hash(b)===file.hash && fileStamp(stat(file.path))===file.stamp
  }finally{fs.closeSync(fd)}
}
function exactChildren(dir:string,entries:Map<string,Entry>){
  const names=new Set([...entries.keys()].filter(k=>k!==dir && path.dirname(k)===dir).map(k=>path.basename(k)))
  const d=fs.opendirSync(dir,{bufferSize:16})
  try{
    for(let e=d.readSync();e;e=d.readSync())if(!names.delete(e.name))return false
    return !names.size
  }finally{d.closeSync()}
}

/** Pin the private OUTSIDE root before queue admission. create() checks it again after waiting. */
export function pinCodeScratch(scratchRoot:string,projectRoot:string){
  const s=stat(scratchRoot),p=stat(projectRoot)
  if(!privateDir(s)||!p.isDirectory()||under(projectRoot,scratchRoot)||under(scratchRoot,projectRoot))return fail()
  const sid=identity(s),pid=identity(p)
  const authorize=()=>{
    const now=stat(scratchRoot)
    if(!privateDir(now)||identity(now)!==sid||identity(stat(projectRoot))!==pid)return fail()
  }
  return Object.freeze({create(){
    authorize()
    const root=fs.mkdtempSync(path.join(scratchRoot,'code-'))
    authorize()
    const entries=new Map<string,Entry>()
    function rememberDirectory(p:string){
      const d=stat(p);if(!privateDir(d))return fail()
      entries.set(p,{path:p,kind:'dir',id:identity(d)})
    }
    rememberDirectory(root)
    let closed=false
    const check=()=>{
      if(closed)return false
      try{
        authorize()
        for(const entry of entries.values()){
          if(entry.kind==='file'){
            if(!fileMatches(entry))return false
          }else{
            const d=stat(entry.path);if(!privateDir(d)||identity(d)!==entry.id||!exactChildren(entry.path,entries))return false
          }
        }
        return true
      }catch{return false}
    }
    const requireLive=()=>{if(!check())return fail()}
    function directory(p:string){
      requireLive()
      if(entries.get(p)?.kind==='dir')return
      fs.mkdirSync(p,{mode:0o700});rememberDirectory(p)
      requireLive()
    }
    function write(p:string,bytes:Uint8Array,mode:number){
      requireLive()
      const fd=fs.openSync(p,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,mode)
      try{
        const s=fs.fstatSync(fd,{bigint:true})
        if(!ownFile(s)||identity(stat(p))!==identity(s))return fail()
        const b=Buffer.from(bytes)
        fs.writeFileSync(fd,b)
        const end=fs.fstatSync(fd,{bigint:true})
        if(!ownFile(end)||fileStamp(stat(p))!==fileStamp(end)||end.size!==BigInt(b.length))return fail()
        entries.set(p,{path:p,kind:'file',hash:hash(b),size:b.length,stamp:fileStamp(end)})
      }finally{fs.closeSync(fd)}
      requireLive();return p
    }
    return Object.freeze({root,check,
      createClaudeHome(){
        const uid=process.getuid?.(),home=path.join(root,'runtime-home')
        if(uid===undefined||entries.has(home))return fail()
        directory(home);directory(path.join(home,'claude-'+uid))
        return home
      },
      writeProgram(bytes:Uint8Array){
        const p=path.join(root,'worker.cjs')
        if(entries.has(p)||!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>128*1024)return fail()
        return write(p,bytes,0o400)
      },
      writeSnapshot(files:readonly {name:string;bytes:Uint8Array}[]){
        const base=path.join(root,'review')
        if(entries.has(base)||!Array.isArray(files)||!safeArtifactNames(files.map(f=>f?.name)))return fail()
        let total=0
        const snap=files.map(({name,bytes})=>{
          if(!(bytes instanceof Uint8Array)||bytes.length>limits.perFile||(total+=bytes.length)>limits.total)return fail()
          return {name,bytes:Buffer.from(bytes)}
        })
        directory(base)
        for(const {name,bytes} of snap){
          const parts=name.split('/');let parent=base
          for(const part of parts.slice(0,-1)){parent=path.join(parent,part);directory(parent)}
          // Deliberately owner-writable: the inspector's *OS sandbox*, not chmod, is read-only.
          write(path.join(base,name),bytes,0o600)
        }
        return base
      },
      dispose(){
        try{
          // Enroll only what we created. Preflight the entire job before removing even one
          // file; a late unknown/linked/replaced entry means retain the remaining job as-is.
          for(const entry of [...entries.values()].reverse()){
            if(!check())return
            if(entry.kind==='dir')fs.rmdirSync(entry.path);else fs.unlinkSync(entry.path)
            entries.delete(entry.path)
          }
        }catch{/* leave anything doubtful; never retry cleanup by unverified pathname */}
        finally{closed=true}
      }
    })
  }})
}
