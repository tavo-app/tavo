// 版本作废的存档（2026-10-22）：判为作废时把**签过名的清单原文 + 签名**存到 userData/update-revoked/，
// 下次启动先读它 —— 断网也能挡住。读的时候**重新验签**：被改过 / 截断 / 换了公钥都当没有，并删掉坏存档。
// 零 electron（目录由调用方传），node --test 直接测。
import fs from 'node:fs'
import path from 'node:path'
import { verifyManifestSignature } from './updateManifest.ts'

const BODY = 'latest.json'
const SIG = 'latest.json.sig'

export function saveRevoked(dir: string, body: Buffer, sig: string): void {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, SIG), sig)
  fs.writeFileSync(path.join(dir, BODY), body)
}

export function clearRevoked(dir: string): void {
  for (const f of [BODY, SIG]) fs.rmSync(path.join(dir, f), { force: true })
}

export function loadRevoked(dir: string, keys: readonly string[]): { body: Buffer; manifest: Record<string, unknown> } | null {
  let body: Buffer, sig: string
  try {
    body = fs.readFileSync(path.join(dir, BODY))
    sig = fs.readFileSync(path.join(dir, SIG), 'utf8')
  } catch {
    return null
  }
  if (!verifyManifestSignature(body, sig, keys)) { clearRevoked(dir); return null }
  try {
    const manifest = JSON.parse(body.toString('utf8')) as unknown
    if (!manifest || typeof manifest !== 'object') throw new Error('not object')
    return { body, manifest: manifest as Record<string, unknown> }
  } catch {
    clearRevoked(dir)
    return null
  }
}
