// Pure byte sealing. Names are display/lookup labels, NEVER filesystem handles.
// Only an authenticated native adapter may return previously captured, explicitly granted bytes
// for this exact task/delivery/revision. This module does not open paths, hard-link anything,
// consult a CWD, decode provider-supplied base64, or extract files to a worktree.
import { createHash } from 'node:crypto'
import type { BotDeliveryPin } from './runReview.ts'

export interface RelayArtifactCapture {
  pin: BotDeliveryPin
  revision: string
  files: readonly {name: string; bytes: Uint8Array; sha256: string}[]
}
export interface RelaySealedFile { name: string; size: number; sha256: string; base64: string }
export const RELAY_CLAUDE_TEXT = Object.freeze({ bytes:8*1024, lines:2000 })
export const RELAY_ARTIFACT_LIMITS = Object.freeze({ files:8, perFile:256*1024, total:1024*1024 })
const hex = /^[0-9a-f]{64}$/
export const sameDeliveryPin = (a:BotDeliveryPin,b:BotDeliveryPin) => a.batchId === b.batchId && a.taskId === b.taskId &&
  a.deliveryId === b.deliveryId && a.deliverySeq === b.deliverySeq && a.scope.projectId === b.scope.projectId &&
  a.scope.botId === b.scope.botId && a.scope.parentId === b.scope.parentId && a.scope.runId === b.scope.runId

export function safeArtifactNames(names: readonly string[]): boolean {
  if (!Array.isArray(names) || !names.length || names.length > RELAY_ARTIFACT_LIMITS.files) return false
  const seen = new Set<string>()
  for(const name of names) {
    if(typeof name !== 'string' || !name || name.length > 240 || name.normalize('NFC') !== name ||
      /[\\:<>"|?*\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(name)) return false
    const parts = name.split('/')
    if(parts.length > 12 || parts.some(p=>!p || p.startsWith('.') || p !== p.trim() || p.endsWith('.') ||
      /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])([.]|$)/i.test(p))) return false
    const key = name.toLowerCase()
    // Do not allow a manifest to use a name both as a regular file and as a directory.
    if([...seen].some(v=>v === key || v.startsWith(key+'/') || key.startsWith(v+'/'))) return false
    seen.add(key)
  }
  return true
}

export function sealRelayArtifacts(revision:string,pin:BotDeliveryPin,names:readonly string[],
  capture:RelayArtifactCapture|undefined): RelaySealedFile[] | undefined {
  if(!safeArtifactNames(names) || capture?.revision !== revision || !capture.pin?.scope || !sameDeliveryPin(capture.pin,pin) ||
    !Array.isArray(capture.files) || capture.files.length !== names.length) return
  const byName = new Map(capture.files.map(f=>[f?.name,f]))
  if(byName.size !== names.length) return
  const result:RelaySealedFile[] = []
  let size = 0
  for(const name of names) {
    const f = byName.get(name)
    if(!f || !(f.bytes instanceof Uint8Array) || !hex.test(f.sha256)) return
    const len=f.bytes.byteLength
    if(len > RELAY_ARTIFACT_LIMITS.perFile || (size+=len) > RELAY_ARTIFACT_LIMITS.total) return
    // Freeze the view length before copying (the backing buffer may be shared or resizable).
    // Buffer.from(typed array) takes a COPY; never retain the backing memory or resolve the label later.
    const bytes = Buffer.from(new Uint8Array(f.bytes.buffer, f.bytes.byteOffset, len))
    if(bytes.byteLength !== len || createHash('sha256').update(bytes).digest('hex') !== f.sha256) return
    result.push({name, size:bytes.byteLength, sha256:f.sha256, base64:bytes.toString('base64')})
  }
  return result
}
export function sameSealedFiles(a:readonly RelaySealedFile[]|undefined,b:readonly RelaySealedFile[]|undefined): boolean {
  if(!a || !b) return a === b
  return Array.isArray(a) && a.length === b.length && b.every((f,i)=>{
    const x=a[i];return !!x && x.name===f.name && x.size===f.size && x.sha256===f.sha256 && x.base64===f.base64
  })
}
