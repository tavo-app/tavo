import path from 'node:path'
import { VECTOR_ENTRY, VECTOR_MAX_BYTES, type VectorFormat } from '../../shared/vectorEditor.ts'

export function canAttachVector(rec: { owner: number; partition: string; claimed: boolean }, owner: number, url: string, partition: string) {
  return !rec.claimed && rec.owner === owner && rec.partition === partition && url === VECTOR_ENTRY
}

export function makeSaveState() {
  let saved: string | undefined
  let current: string | undefined
  let ready = false
  let error = false
  return {
    observe(x: unknown) {
      const v = x as { revision?: unknown; ready?: unknown; error?: unknown } | null
      ready = v?.ready === true && typeof v.revision === 'string' && /^\d{1,21}$/.test(v.revision)
      error = v?.error === true
      if (typeof v?.revision === 'string' && /^\d{1,21}$/.test(v.revision)) current = v.revision
      if (ready && saved === undefined) saved = current
    },
    snapshot() { return { ready, dirty: current !== undefined && current !== saved, error, revision: current } },
    confirm(revision: string, format: VectorFormat) { if (format === 'native') saved = revision },
  }
}

export async function boundedArtifact(request: Request, signal: AbortSignal, limit=VECTOR_MAX_BYTES): Promise<Buffer> {
  if (!request.body || signal.aborted || request.headers.get('Content-Type') !== 'application/octet-stream' ||
    !Number.isSafeInteger(limit) || limit<1 || limit>VECTOR_MAX_BYTES)
    throw new Error('invalid artifact')
  const read = request.body.getReader()
  const cancel = () => { void read.cancel().catch(() => {}) }
  signal.addEventListener('abort', cancel, { once: true })
  let size = 0
  const chunks: Buffer[] = []
  try {
    for (;;) {
      const { value, done } = await read.read()
      if (signal.aborted) throw new Error('expired')
      if (done) break
      size += value.byteLength
      if (size > limit) throw new Error('oversized')
      chunks.push(Buffer.from(value))
    }
    if (!size) throw new Error('empty')
    return Buffer.concat(chunks, size)
  } finally {
    cancel()
    signal.removeEventListener('abort', cancel)
    read.releaseLock()
  }
}

/** Select a fixture location, never a caller-supplied root. The owner still checks registry and guards. */
export function vectorVerificationFolder(home:string,project:{path:string;pastPaths?:string[]},native:boolean){
  const original=path.join(home,'vector-project')
  if(project.path===original)return {root:original,relocated:false}
  const relocated=path.join(path.dirname(home),'vector-project-relocated')
  // Not a general directory picker. Only the native verification fixture can
  // follow a recorded move to the single reserved sibling of the owned profile.
  // It is outside userData so the unchanged project picker can authorize it.
  return native&&project.path===relocated&&project.pastPaths?.includes(original)?{root:relocated,relocated:true}:null
}
