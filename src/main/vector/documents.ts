/** Isolated vector revisions. Not registered as an IPC endpoint or enabled in the main app. */
import { constants } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { link, lstat, mkdir, open, realpath, unlink } from 'node:fs/promises'
import path from 'node:path'

export type VectorRootIdentity = {dev:bigint;ino:bigint}
export type Guard = (target: string) => { ok: true; path: string } | { ok: false }
import { VECTOR_MAX_BYTES, VECTOR_OUTPUT_DIR, type VectorFormat, type VectorOutputFormat, type VectorRevision } from '../../shared/vectorEditor.ts'
import { validateVectorInput, type VectorInputFormat } from './inputFiles.ts'
import { outputExtension, safeOutputStem, validateVectorOutput } from './outputFiles.ts'
import { VECTOR_DOCUMENTS_DIR } from './storage.ts'
export type { VectorFormat, VectorRevision } from '../../shared/vectorEditor.ts'

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const maxBytes = VECTOR_MAX_BYTES
const ext = { native: 'graphite', svg: 'svg', png: 'png', jpg:'jpg', webp:'webp' } as const
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const fail = (): never => { throw new Error('vector revision unavailable') }
const correctSize = (size: number) => Number.isSafeInteger(size) && size > 0 && size <= maxBytes

function signature(format: VectorFormat, bytes: Buffer): boolean {
  if (format === 'native') return bytes.subarray(0, 4).toString('hex') === '504b0304'
  if (format === 'png') return bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
  if (format === 'svg') return /^\s*(?:<\?xml[^>]*>\s*)?<svg[\s/>]/.test(bytes.subarray(0, 1024).toString('utf8'))
  return false
}

/** Pass the existing fsGuard adapters and the real root from the host's owned project registry.
 * Guards are checked around final publication. Never use the input as a caller-selected filename. */
export function createVectorDocuments(options: { root: string; guardPath: Guard; guardDir: Guard; rootIdentity?: VectorRootIdentity }) {
  const { root, guardPath, guardDir, rootIdentity } = options
  if (!path.isAbsolute(root) || path.normalize(root) !== root) fail()
  const checked = (guard: Guard, target: string) => {
    const result = guard(target)
    if (!result.ok || result.path !== target) fail()
  }
  async function inspectDir(target: string) {
    checked(guardDir, target)
    const st = await lstat(target, { bigint: true })
    if (!st.isDirectory() || st.isSymbolicLink() || await realpath(target) !== target ||
      target===root&&rootIdentity&&(st.dev!==rootIdentity.dev||st.ino!==rootIdentity.ino)) fail()
    return st
  }

  function revisionParts(documentId:string){
    if(!uuid.test(documentId))return fail()
    return [...VECTOR_DOCUMENTS_DIR,documentId]
  }

  async function prepare(pieces: readonly string[], create: boolean, stillOwned=()=>true) {
    const rootStat = await inspectDir(root)
    let current = root
    for (const piece of pieces) {
      if(!stillOwned())return fail()
      current = path.join(current, piece)
      checked(guardDir, current)
      if (create) {
        try { await mkdir(current, { mode: 0o700 }) }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
      }
      await inspectDir(current)
    }
    const docStat = await inspectDir(current)
    return {
      dir: current,
      async unchanged() {
        const r = await inspectDir(root)
        const d = await inspectDir(current)
        if (r.dev !== rootStat.dev || r.ino !== rootStat.ino || d.dev !== docStat.dev || d.ino !== docStat.ino) fail()
      },
    }
  }

  async function publish(pieces:readonly string[],fileName:string,bytes:Buffer,stillOwned=()=>true) {
    try {
      const loc=await prepare(pieces,true,stillOwned)
      const destination=path.join(loc.dir,fileName)
      const temporary=path.join(loc.dir,'.vector-'+randomUUID()+'.part')
      checked(guardPath,destination);checked(guardPath,temporary)
      await loc.unchanged()
      if(!stillOwned())return fail()
      const fd=await open(temporary,constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW|constants.O_WRONLY,0o600)
      try{
        await fd.writeFile(bytes);await fd.sync()
        const written=await fd.stat({bigint:true})
        await loc.unchanged()
        checked(guardPath,destination);checked(guardPath,temporary)
        const named=await lstat(temporary,{bigint:true})
        if(!named.isFile()||named.dev!==written.dev||named.ino!==written.ino)return fail()
        if(!stillOwned()){
          await unlink(temporary) // These are still the owned directory and temporary inode.
          return fail()
        }
        // A hard link will not overwrite any existing revision or user file.
        await link(temporary,destination)
        await loc.unchanged()
        const published=await lstat(destination,{bigint:true})
        if(!published.isFile()||published.dev!==written.dev||published.ino!==written.ino)return fail()
        await unlink(temporary)
      }finally{
        await fd.close()
      }
    }catch{
      // Do not touch an uncertain path after a directory/identity failure; partials are never opened.
      return fail()
    }
  }
  async function publishRevision<F extends VectorInputFormat>(documentId:string,format:F,input:Uint8Array,stillOwned=()=>true):Promise<Omit<VectorRevision,'format'>&{format:F}> {
    if(!(input instanceof Uint8Array)||!correctSize(input.byteLength)||!Object.hasOwn(ext,format))return fail()
    const bytes=Buffer.from(input),revision=randomUUID()
    await publish(revisionParts(documentId),revision+'.'+ext[format],bytes,stillOwned)
    return {documentId,revision,format,size:bytes.length,sha256:digest(bytes)}
  }
  return {
    async write(documentId:string,format:VectorFormat,input:Uint8Array,stillOwned=()=>true):Promise<VectorRevision> {
      if(!(input instanceof Uint8Array)||!correctSize(input.byteLength)||!signature(format,Buffer.from(input)))return fail()
      return publishRevision(documentId,format,input,stillOwned)
    },
    async copyInput(documentId:string,name:string,input:Uint8Array,stillOwned=()=>true) {
      if(!stillOwned())return fail()
      const file=await validateVectorInput(name,input)
      if(!stillOwned())return fail()
      return publishRevision(documentId,file.format,file.bytes,stillOwned)
    },
    async writeOutput(format:VectorOutputFormat,label:string,input:Uint8Array,stillOwned=()=>true):Promise<string>{
      if(!(input instanceof Uint8Array)||!correctSize(input.byteLength)||typeof label!=='string'||label.length>144||!stillOwned())return fail()
      const bytes=Buffer.from(input)
      await validateVectorOutput(format,bytes)
      if(!stillOwned())return fail()
      const fileName=safeOutputStem(label)+'--'+randomUUID()+'.'+outputExtension(format)
      await publish([VECTOR_OUTPUT_DIR],fileName,bytes,stillOwned)
      return fileName
    },
    async read(ref: VectorRevision): Promise<Buffer> {
      try {
        if (ref.format !== 'native' || !uuid.test(ref.revision) || !/^[0-9a-f]{64}$/.test(ref.sha256) || !correctSize(ref.size)) return fail()
        const loc = await prepare(revisionParts(ref.documentId), false)
        const name = path.join(loc.dir, ref.revision + '.graphite')
        checked(guardPath, name)
        await loc.unchanged()
        const fd = await open(name, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
        try {
          const stat = await fd.stat({ bigint: true })
          if (!stat.isFile() || stat.size !== BigInt(ref.size)) return fail()
          const result = Buffer.alloc(ref.size + 1)
          const { bytesRead } = await fd.read(result, 0, result.length, 0)
          const bytes = result.subarray(0, bytesRead)
          if (bytesRead !== ref.size || digest(bytes) !== ref.sha256 || !signature('native', bytes)) return fail()
          await loc.unchanged()
          return bytes
        } finally {
          await fd.close()
        }
      } catch {
        return fail()
      }
    },
  }
}
