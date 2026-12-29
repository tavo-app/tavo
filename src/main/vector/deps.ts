/** Engine pack loader. Shared EVP1 and hash utility, no viewer IDs.
 *  Two sources, same pin / size / checksum / atomic-install rules:
 *  - loopback fixture (unpackaged verification only): one direct socket to 127.0.0.1, no proxy, no redirect;
 *  - production (2026-12-14): one injected fetch (electron net.fetch) of a fixed https URL, redirect refused, no HTTP cache. */
import { createHash, randomUUID } from 'node:crypto'
import { get } from 'node:http'
import { constants } from 'node:fs'
import { lstat, mkdir, open, realpath, rename, unlink } from 'node:fs/promises'
import path from 'node:path'
import { DOWNLOAD_IDLE_TIMEOUT_MS, sha256File } from '../web/viewerDepsCore.ts'
import { readVectorPack, type VectorAsset } from './bundle.ts'
import type { VectorPackStatus, VectorPullCode, VectorPullResult } from '../../shared/vectorDownload.ts'

export function vectorFixturePort(packaged: boolean, verify: unknown, base: unknown): number | null {
  if (packaged || verify !== '1' || typeof base !== 'string') return null
  const m = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/$/.exec(base)
  return m && Number(m[1]) <= 65535 ? Number(m[1]) : null
}

/** Which vector environment this process runs. Only an unpackaged EAS_VERIFY=1 instance with a literal
 *  loopback fixture keeps the old verification modes (fixture project + pinned test pack); everything else,
 *  packaged builds included, is the normal product. Packaged builds can never reach the fixture branch. */
export type VectorMode = { kind: 'fixture'; port: number; native: boolean } | { kind: 'production' }
export function vectorMode(packaged: boolean, verify: unknown, base: unknown, native: unknown): VectorMode {
  const port = vectorFixturePort(packaged, verify, base)
  return port === null ? { kind: 'production' } : { kind: 'fixture', port, native: native === '1' }
}

/** 和 viewerDepsCore 的 FetchLike 一样，多一个 headers：要求原样字节（Accept-Encoding: identity） */
export type VectorFetch = (url: string, init: { signal: AbortSignal; redirect: 'error'; cache: 'no-store'; headers: Record<string, string> }) => Promise<Response>
export type VectorSource = { kind: 'loopback'; port: number } | { kind: 'fetch'; url: string; fetch: VectorFetch }
const PACK_FILE = /^vector-graphite-v[0-9]+(?:-[0-9a-f]{8})?\.pack$/

type Pin = Readonly<{ file: string; bytes: number; sha256: string; manifestSha256: string; version: string; engineCommit: string }>
type Job = { owner: string; received: number; ac: AbortController; abortCode?: 'cancelled' | 'timeout'; publishing?: boolean }
type Stamp = string

class Failure extends Error {
  readonly code: VectorPullCode
  constructor(code: VectorPullCode) { super(code); this.code = code }
}
const stamp = (s: Awaited<ReturnType<typeof lstat>>) => [s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join(':')

function sourceOk(source: VectorSource, file: string): boolean {
  if (source.kind === 'loopback') return Number.isInteger(source.port) && source.port > 0 && source.port <= 65535
  if (typeof source.fetch !== 'function' || typeof source.url !== 'string') return false
  try {
    const u = new URL(source.url)
    return u.protocol === 'https:' && !u.search && !u.hash && !source.url.includes('?') && !source.url.includes('#') &&
      !u.username && !u.password && u.pathname.endsWith('/' + file)
  } catch { return false }
}

export function createVectorDeps({ dir, port, source: given, pin, idleMs = DOWNLOAD_IDLE_TIMEOUT_MS, verify = readVectorPack }: {
  dir: string; port?: number; source?: VectorSource; pin: Pin; idleMs?: number
  /** 只给测试换成慢的；正式路径永远是 readVectorPack */
  verify?: typeof readVectorPack
}) {
  const source: VectorSource = given ?? { kind: 'loopback', port: port as number }
  const available = path.isAbsolute(dir) && PACK_FILE.test(pin.file) && sourceOk(source, pin.file) &&
    /^[0-9a-f]{64}$/.test(pin.sha256) &&
    /^[0-9a-f]{64}$/.test(pin.manifestSha256) && Number.isSafeInteger(pin.bytes) && pin.bytes > 0 && pin.bytes < 120_000_000
  const final = path.join(dir, available ? pin.sha256 + '.pack' : 'invalid')
  let active: Job | undefined
  let certified: Stamp | undefined
  let memo: { key: Stamp; assets: Map<string,VectorAsset> } | undefined

  async function dirIdentity(create = false) {
    const parent = path.dirname(dir)
    if (await realpath(parent) !== parent) throw new Failure('disk')
    if (create) {
      try { await mkdir(dir, { mode: 0o700 }) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
    }
    const st = await lstat(dir)
    if (!st.isDirectory() || st.isSymbolicLink() || await realpath(dir) !== dir) throw new Failure('disk')
    return st.dev + ':' + st.ino
  }

  async function installed(): Promise<Stamp | null> {
    if (!available) return null
    try {
      await dirIdentity()
      const st = await lstat(final)
      if (!st.isFile() || st.isSymbolicLink() || st.size !== pin.bytes) return null
      const key = stamp(st)
      if (certified === key) return key
      if (await sha256File(final) !== pin.sha256 || stamp(await lstat(final)) !== key) return null
      certified = key
      return key
    } catch { return null }
  }

  function stopReason(job: Job) {
    if (job.ac.signal.aborted) throw new Failure(job.abortCode ?? 'cancelled')
  }

  async function transfer(job: Job, temporary: string, directory: string) {
    const fh = await open(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW | constants.O_WRONLY, 0o600)
    const cleanup = async () => {
      if (await dirIdentity() === directory) await unlink(temporary)
    }
    let request: ReturnType<typeof get> | undefined
    // fetch 源的响应体：没读完就失败时要显式收掉，不能等 GC（复审 2026-12-14）
    let pending: ReadableStream<Uint8Array> | undefined
    let stage: VectorPullCode = 'network'
    const h = createHash('sha256')
    // Idle watchdog for both sources: no new bytes for idleMs → timeout (the proxy-stuck symptom).
    let idle: ReturnType<typeof setTimeout> | undefined
    const kick = () => {
      if (idle) clearTimeout(idle)
      idle = setTimeout(() => { if (!job.ac.signal.aborted) { job.abortCode = 'timeout'; job.ac.abort() } }, idleMs)
    }
    try {
      kick()
      // decoded：传输层已经解过压缩（Chromium 的 net.fetch），压缩 / 长度头说的是线上字节，不能拿来比；以字节数 + sha256 为准
      let input: { status: number; header: (name: string) => string | undefined; body: AsyncIterable<Uint8Array>; decoded: boolean }
      if (source.kind === 'loopback') {
        const res = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
          // Direct one-hop localhost socket; no ambient HTTP proxy or redirect.
          request = get({ hostname:'127.0.0.1', port:source.port, path:'/' + pin.file, agent:false, signal:job.ac.signal,
            headers:{ 'Accept-Encoding':'identity', 'Cache-Control':'no-store' } }, resolve)
          request.on('error', reject)
        })
        input = { status: res.statusCode ?? 0, header: n => { const v = res.headers[n]; return typeof v === 'string' ? v : undefined }, body: res, decoded: false }
      } else {
        // Fixed URL from the compiled pin; redirects are an error, never followed; no HTTP cache so a retry re-reads the wire.
        // 要原样字节（identity）；就算中间哪层还是压了，下面也只认解出来的字节数与 sha256
        const res = await source.fetch(source.url, { signal: job.ac.signal, redirect: 'error', cache: 'no-store', headers: { 'Accept-Encoding': 'identity' } })
        if (!res.body) throw new Failure('http')
        pending = res.body
        input = { status: res.status, header: n => res.headers.get(n) ?? undefined, body: res.body as unknown as AsyncIterable<Uint8Array>, decoded: true }
      }
      const encoding = input.header('content-encoding')
      if (input.status !== 200 || (!input.decoded && encoding && encoding !== 'identity')) throw new Failure('http')
      const length = input.header('content-length')
      if (!input.decoded && length !== undefined && length !== String(pin.bytes)) throw new Failure('size')
      for await (const raw of input.body) {
        kick()
        stopReason(job)
        const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(raw)
        if (job.received + bytes.length > pin.bytes) throw new Failure('size')
        stage = 'disk'
        for (let n = 0; n < bytes.length;) {
          const { bytesWritten } = await fh.write(bytes, n, bytes.length - n)
          if (!bytesWritten) throw new Failure('disk')
          n += bytesWritten
        }
        stage = 'network'
        h.update(bytes)
        job.received += bytes.length
      }
      // 字节收完了：看门狗只管「在收字节」，后面的落盘 / 校验再慢（杀毒扫新文件）也不算卡住；用户取消仍由 stopReason 判
      if (idle) clearTimeout(idle)
      pending = undefined
      if (job.received !== pin.bytes) throw new Failure('size')
      if (h.digest('hex') !== pin.sha256) throw new Failure('checksum')
      stage = 'disk'
      await fh.sync()
      if (await dirIdentity() !== directory) throw new Failure('disk')
      const st = await fh.stat()
      if (stamp(await lstat(temporary)) !== stamp(st)) throw new Failure('disk')
      stage = 'checksum'
      const assets = await verify(temporary, pin.manifestSha256)
      stopReason(job)
      stage = 'disk'
      if (await dirIdentity() !== directory || stamp(await lstat(temporary)) !== stamp(st)) throw new Failure('disk')
      stopReason(job)
      // Only our own generated cache name; failed downloads never replace it.
      job.publishing = true
      await rename(temporary, final)
      certified = stamp(await lstat(final))
      memo = { key: certified, assets }
    } catch (err) {
      if (job.abortCode) throw new Failure(job.abortCode)
      if (err instanceof Failure) throw err
      throw Object.assign(new Failure(stage), { cause: err })
    } finally {
      if (idle) clearTimeout(idle)
      request?.destroy()
      await pending?.cancel().catch(() => {})
      await fh.close()
      await cleanup().catch(() => {})
    }
  }

  return {
    async status(): Promise<VectorPackStatus> {
      const has = await installed()
      return { available, installed: !!has, downloading: !!active, received: active?.received ?? (has ? pin.bytes : 0), total: available ? pin.bytes : 0 }
    },
    async download(owner: string): Promise<VectorPullResult> {
      if (!available) return {ok:false,code:'unavailable'}
      if (active) return {ok:false,code:'busy'}
      const job:Job = { owner, received:0, ac:new AbortController() }
      active = job
      try {
        const cached = await installed()
        stopReason(job)
        if (cached) return {ok:true}
        const key = await dirIdentity(true)
        stopReason(job)
        await transfer(job, path.join(dir, 'vector-' + randomUUID() + '.part'), key)
        return {ok:true}
      } catch (err) {
        const code = err instanceof Failure ? err.code : 'disk'
        // Only the code reaches the UI; the underlying cause stays in the main log for diagnosis.
        const cause = (err as { cause?: unknown })?.cause
        console.warn('[vector-deps] download failed:', code, cause ? String(cause) : '')
        return {ok:false,code}
      } finally {
        if (job === active) active = undefined
      }
    },
    cancel(owner: string): boolean {
      if (!active || active.owner !== owner || active.ac.signal.aborted || active.publishing) return false
      active.abortCode = 'cancelled'
      active.ac.abort()
      return true
    },
    async assets(): Promise<Map<string,VectorAsset>> {
      const key = await installed()
      if (!key) throw new Failure('unavailable')
      if (memo?.key === key) return memo.assets
      const assets = await readVectorPack(final, pin.manifestSha256)
      if (stamp(await lstat(final)) !== key) throw new Failure('checksum')
      memo = { key, assets }
      return assets
    },
  }
}

export function vectorNativeEnabled(packaged:boolean,verify:unknown,base:unknown,native:unknown):boolean { return native==='1'&&vectorFixturePort(packaged,verify,base)!==null }
