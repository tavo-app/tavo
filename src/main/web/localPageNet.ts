// 本机网页「允许联网」的记录 ＋ 每个 guest 的提示盒子（任务 7 · 首启 0 期安全批 S2 ②）。不引 electron，node --test 直接测。
//
//  · createPageNet：userData/local-page-net.json = { version: 1, files: { path, at }[] }，最多 PAGE_NET_MAX 条（挤掉 at 最旧的）。
//    键是本机文件路径（localPageSession.committedFileOf 给的那个，主框架 did-navigate 记下的，pushState 改不了）。
//    原子写（atomicFile.writeFileAtomic）；读坏了（半截 / 形状不对 / 读不出）复制一份 `.bad-*` 留底、当没放行过 —— 坏了只会更严。
//    **只在挂载选分区时读**（localPageAttach）；网络闸不读它（放行依据是挂载时选的会话，结构测试钉着）。
//  · createNoticeBox：每个 guest 留最近一条没处理的提示。net 从这次整页导航起只报第一条（页首几十个 CDN 请求不刷屏）；
//    nav / window 同一网址 1 秒内只算一次（页面循环跳 / 开窗不刷屏）。主框架 did-navigate 时 clear。
import { keepBadCopy, readJsonFile, writeFileAtomic } from '../atomicFile.ts'
import type { LocalNotice } from '../../shared/localPageUrl.ts'

export type { LocalNotice }

export const PAGE_NET_MAX = 200
const DEDUPE_MS = 1000
/** 推给渲染层显示的网址最多这么长（主进程自己留完整值） */
export const DISPLAY_URL_MAX = 2048
/** 每个 guest 推送提示的最小间隔：页面循环 location= 不能把工作台推死 */
export const PUSH_EVERY_MS = 1000

/** 给用户看的网址：去掉 userinfo（`https://bank.com@evil.example/` 只剩真正的主机），再截到 DISPLAY_URL_MAX。
 *  解析不了的原样截断（file: / about: 本来就没有 userinfo） */
export function displayUrlOf(url: string): string {
  let u = url
  if (/^https?:/i.test(url)) {
    try {
      const p = new URL(url)
      p.username = ''
      p.password = ''
      u = p.href
    } catch { u = url.replace(/^(https?:\/\/)[^/?#]*@/i, '$1') }
  }
  return u.length > DISPLAY_URL_MAX ? u.slice(0, DISPLAY_URL_MAX) : u
}

/** 每个 guest 每 PUSH_EVERY_MS 最多推一次；被压住的不丢，窗口一过推最新那条（send 时现取，调用方给的是「取最新并发送」） */
export function createPushThrottle(o: { now?: () => number; schedule?: (fn: () => void, ms: number) => void } = {}): { push(guestId: number, send: () => void): void; forget(guestId: number): void } {
  const now = o.now ?? Date.now
  const schedule = o.schedule ?? ((fn, ms) => { setTimeout(fn, ms).unref?.() })
  const last = new Map<number, number>()
  const waiting = new Map<number, () => void>()
  return {
    push(guestId, send) {
      const t = now()
      const at = last.get(guestId)
      if (at === undefined || t - at >= PUSH_EVERY_MS) { last.set(guestId, t); send(); return }
      const had = waiting.has(guestId)
      waiting.set(guestId, send) // 只留最新的
      if (had) return
      schedule(() => {
        const fn = waiting.get(guestId)
        waiting.delete(guestId)
        if (!fn) return
        last.set(guestId, now())
        fn()
      }, PUSH_EVERY_MS - (t - at))
    },
    forget(guestId) { last.delete(guestId); waiting.delete(guestId) }
  }
}

interface NetEntry { path: string; at: number }
interface NetFile { version: 1; files: NetEntry[] }
const isNetFile = (v: unknown): v is NetFile => {
  if (typeof v !== 'object' || v === null) return false
  const o = v as { version?: unknown; files?: unknown }
  return o.version === 1 && Array.isArray(o.files) && o.files.every((f) => typeof f === 'object' && f !== null && typeof (f as NetEntry).path === 'string' && typeof (f as NetEntry).at === 'number')
}

export function createPageNet(o: { file: string; now?: () => number }): { has(realFile: string): boolean; set(realFile: string, on: boolean): void } {
  const now = o.now ?? Date.now
  let files: NetEntry[] | null = null
  const load = (): NetEntry[] => {
    if (files) return files
    const r = readJsonFile(o.file, isNetFile)
    if (r.state === 'ok') files = r.value.files.slice()
    else {
      if (r.state === 'bad') { try { keepBadCopy(o.file) } catch { /* 留底失败也照样当空 */ } }
      files = []
    }
    return files
  }
  return {
    has: (realFile) => load().some((f) => f.path === realFile),
    set: (realFile, on) => {
      const next = load().filter((f) => f.path !== realFile)
      if (on) next.push({ path: realFile, at: now() })
      next.sort((a, b) => a.at - b.at)
      const kept = next.slice(-PAGE_NET_MAX)
      writeFileAtomic(o.file, JSON.stringify({ version: 1, files: kept } satisfies NetFile, null, 2) + '\n') // 写失败就抛，内存里的不动
      files = kept
    }
  }
}

export function createNoticeBox(o: { now?: () => number } = {}): { put(guestId: number, n: LocalNotice): boolean; peek(guestId: number): LocalNotice | null; clear(guestId: number): void } {
  const now = o.now ?? Date.now
  const boxes = new Map<number, { notice: LocalNotice | null; netSeen: boolean; last: Map<string, number> }>()
  const boxOf = (id: number): { notice: LocalNotice | null; netSeen: boolean; last: Map<string, number> } => {
    let b = boxes.get(id)
    if (!b) { b = { notice: null, netSeen: false, last: new Map() }; boxes.set(id, b) }
    return b
  }
  return {
    put(guestId, n) {
      const b = boxOf(guestId)
      if (n.kind === 'net') {
        if (b.netSeen) return false
        b.netSeen = true
      } else {
        const key = n.kind + '\0' + n.url
        const t = now()
        const at = b.last.get(key)
        if (at !== undefined && t - at < DEDUPE_MS) return false
        b.last.set(key, t)
        if (b.last.size > 32) b.last.delete(b.last.keys().next().value as string)
      }
      b.notice = n
      return true
    },
    peek: (guestId) => boxes.get(guestId)?.notice ?? null,
    clear: (guestId) => { boxes.delete(guestId) }
  }
}
