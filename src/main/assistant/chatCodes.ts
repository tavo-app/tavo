// 助理对话里「对话短码 ↔ 画布节点」的登记表 + 读授权 + 读游标 + 项目短码 + 点名块随机串，按助理对话存档名（assistantChatKey）落盘。
// 为什么按存档名：会话 id 每轮 / 每次重启都换，存档名跨进程跨重启不变；「新对话」= 新存档名，自然是干净的新桶（设计 §3.1–3.2）。
// 纯 fs、零 electron。读不出 / 损坏都失败关闭：授权恒不成立，工具回「编号已失效，请重新 @」，绝不复用旧号。
import fs from 'node:fs'
import path from 'node:path'

export interface ChatCodesHandle {
  nonce(): string
  codeFor(nodeId: string, hint?: { leafId?: string }): string
  nodeOf(code: string): { nodeId: string; leafId?: string } | undefined
  authorize(code: string): void
  isAuthorized(code: string): boolean
  /** 按画布节点查授权（召回用：手里只有节点 id）。只读，不建桶、不发新码 */
  isNodeAuthorized(nodeId: string): boolean
  projectCode(projectId: string): string
  projectIdOf(pcode: string): string | undefined
  cursor(code: string): number
  setCursor(code: string, n: number): void
}
export interface ChatCodes { forChat(chatKey: string): ChatCodesHandle }

interface Bucket {
  at: number; nonce: string
  nodes: Record<string, string>; codes: Record<string, { nodeId: string; leafId?: string }>
  authorized: string[]; cursors: Record<string, number>
  projects: Record<string, string>; pcodes: Record<string, string>
}
interface Table { v: 1; salt: string; chats: Record<string, Bucket> }

const DEFAULT_MAX = 500
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function parse(raw: string): Table | null {
  try {
    const v = JSON.parse(raw) as unknown
    if (!isObj(v) || v.v !== 1 || typeof v.salt !== 'string' || !isObj(v.chats)) return null
    for (const b of Object.values(v.chats)) {
      if (!isObj(b) || typeof b.at !== 'number' || typeof b.nonce !== 'string' || !isObj(b.nodes) || !isObj(b.codes) || !Array.isArray(b.authorized) || !isObj(b.cursors) || !isObj(b.projects) || !isObj(b.pcodes)) return null
    }
    return v as unknown as Table
  } catch { return null }
}

/** FNV-1a 32 位 */
function fnv(s: string): number { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 } return h >>> 0 }

export function createChatCodes(opts: { file: string; now?: () => number; rand?: () => number; max?: number }): ChatCodes {
  const now = opts.now ?? Date.now
  const rand = opts.rand ?? Math.random
  const max = opts.max ?? DEFAULT_MAX
  let table: Table | null = null
  let unreadable = false
  const hex8 = (): string => Array.from({ length: 8 }, () => Math.floor(rand() * 16).toString(16)).join('')
  const freshSalt = (): string => hex8() + hex8()

  const persist = (): void => {
    if (unreadable || !table) return
    const entries = Object.entries(table.chats).sort((a, b) => b[1].at - a[1].at).slice(0, max)
    table = { ...table, chats: Object.fromEntries(entries) }
    try {
      fs.mkdirSync(path.dirname(opts.file), { recursive: true })
      const tmp = `${opts.file}.tmp-${process.pid}`
      fs.writeFileSync(tmp, JSON.stringify(table))
      fs.renameSync(tmp, opts.file)
    } catch (e) { console.warn('[assistant] 对话短码没能写盘（这个进程里仍然有效）：', e instanceof Error ? e.message : e) }
  }
  const load = (): Table => {
    if (table) return table
    let raw: string
    try { raw = fs.readFileSync(opts.file, 'utf8') } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') unreadable = true
      return (table = { v: 1, salt: freshSalt(), chats: {} })
    }
    const parsed = parse(raw)
    if (parsed) return (table = parsed)
    try { fs.renameSync(opts.file, opts.file + '.bad') } catch { /* 挪不动就留着 */ }
    table = { v: 1, salt: freshSalt(), chats: {} } // 换新 salt：同一个节点不会再拿到损坏之前发出去的那个码
    persist()
    return table
  }
  /** 只读查询用：没有这个对话的桶就返回 undefined，**不创建**（否则随便问一个没见过的对话会新建桶、还可能把别的对话的桶挤出上限） */
  const peek = (key: string): Bucket | undefined => load().chats[key]
  const bucketOf = (key: string): Bucket => {
    const t = load()
    let b = t.chats[key]
    if (!b) { b = t.chats[key] = { at: now(), nonce: hex8(), nodes: {}, codes: {}, authorized: [], cursors: {}, projects: {}, pcodes: {} }; persist() }
    return b
  }
  const touch = (b: Bucket): void => { b.at = now(); persist() }

  return {
    forChat(chatKey) {
      return {
        nonce: () => bucketOf(chatKey).nonce,
        codeFor(nodeId, hint) {
          const b = bucketOf(chatKey), t = load()
          const have = b.nodes[nodeId]
          if (have) return have
          for (let n = 0; ; n++) {
            const code = 'd' + fnv(`${t.salt}:${nodeId}:${n}`).toString(36).padStart(4, '0').slice(-4 - Math.floor(n / 8))
            if (b.codes[code]) continue
            b.nodes[nodeId] = code
            b.codes[code] = { nodeId, ...(hint?.leafId ? { leafId: hint.leafId } : {}) }
            touch(b)
            return code
          }
        },
        nodeOf(code) { if (unreadable) return undefined; const c = peek(chatKey)?.codes[code]; return c ? { ...c } : undefined },
        authorize(code) { const b = bucketOf(chatKey); if (b.codes[code] && !b.authorized.includes(code)) { b.authorized.push(code); touch(b) } },
        isAuthorized(code) { if (unreadable) return false; return peek(chatKey)?.authorized.includes(code) ?? false },
        isNodeAuthorized(nodeId) {
          if (unreadable) return false
          const b = peek(chatKey); const code = b && Object.prototype.hasOwnProperty.call(b.nodes, nodeId) ? b.nodes[nodeId] : undefined
          return !!code && b!.authorized.includes(code)
        },
        projectCode(projectId) {
          const b = bucketOf(chatKey)
          const have = b.projects[projectId]
          if (have) return have
          const pcode = 'p' + (Object.keys(b.projects).length + 1)
          b.projects[projectId] = pcode; b.pcodes[pcode] = projectId; touch(b)
          return pcode
        },
        projectIdOf(pcode) { return unreadable ? undefined : peek(chatKey)?.pcodes[pcode] },
        cursor(code) { return peek(chatKey)?.cursors[code] ?? 0 },
        setCursor(code, n) { const b = bucketOf(chatKey); b.cursors[code] = Math.max(0, Math.floor(n)); touch(b) }
      }
    }
  }
}
