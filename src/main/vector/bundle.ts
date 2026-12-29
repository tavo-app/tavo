import { createHash } from 'node:crypto'
import { readFile, lstat, realpath } from 'node:fs/promises'
import path from 'node:path'
import { openPack } from '../web/viewerPack.ts'

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
}
export type VectorAsset = { bytes: Buffer; type: string }
export async function readVectorBundle(dir: string, expected: string): Promise<Map<string, VectorAsset>> {
  if (!/^[a-f0-9]{64}$/.test(expected) || await realpath(dir) !== dir) throw new Error('unavailable')
  const manifest = path.join(dir, 'manifest.json')
  const stat = await lstat(manifest)
  if (!stat.isFile() || stat.size > 16 * 1024) throw new Error('unavailable')
  return checkedAssets(await readFile(manifest), expected, async (name, size) => {
    const file = path.join(dir, name)
    if (await realpath(file) !== file) throw new Error('unavailable')
    const st = await lstat(file)
    if (!st.isFile() || st.size !== size) throw new Error('unavailable')
    return readFile(file)
  })
}

export async function readVectorPack(file: string, manifestSha: string): Promise<Map<string, VectorAsset>> {
  const p = await openPack(file)
  if (!p) throw new Error('unavailable')
  const raw = await p.read('manifest.json')
  if (!raw || raw.byteLength > 16 * 1024) throw new Error('unavailable')
  const assets = await checkedAssets(raw, manifestSha, name => p.read(name))
  if (p.names().length !== assets.size + 1) throw new Error('unknown assets')
  return assets
}

async function checkedAssets(raw: Buffer, expected: string, read: (name: string, size: number) => Promise<Buffer | null>) {
  if (sha(raw) !== expected) throw new Error('unavailable')
  const rows: unknown = JSON.parse(raw.toString('utf8'))
  if (!Array.isArray(rows) || rows.length > 40) throw new Error('unavailable')
  const result = new Map<string, VectorAsset>()
  let total = 0
  for (const { name, size, sha256 } of rows) {
    if (typeof name !== 'string' || !/^(?:assets\/)?[a-zA-Z0-9][a-zA-Z0-9._-]{0,125}$/.test(name) ||
        /(?:thumbnail|favicon|branding|service-worker)/i.test(name) || result.has(name)) throw new Error('unavailable')
    const type = mime[path.extname(name)]
    if (!type || !Number.isSafeInteger(size) || size < 1 || (total += size) > 120_000_000) throw new Error('unavailable')
    const bytes = await read(name, size)
    if (!bytes || bytes.length !== size || sha(bytes) !== sha256) throw new Error('unavailable')
    result.set(name, { bytes, type })
  }
  if (!['index.html','third-party-licenses.txt','VectorVerificationSans-OFL.txt'].every(name => result.has(name))) throw new Error('unavailable')
  return result
}
