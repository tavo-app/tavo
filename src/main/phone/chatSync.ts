// 手机对话只发变了的（2026-10-22，同源 P1a）。手机看着一段正在跑的对话时每 0.9 秒拉一次：
// 每轮记一个指纹，变了就给它一个新的版本号；手机带上次的版本号（since）来，只回比它新的轮次 + 整个窗口的顺序表（处理裁剪）。
// 流式那条每次都在变，整条重发太费（长回答几千字 × 每秒一次）：手机报上手里那条的长度和末尾 ≤32 个字，对得上只发新增那截，
// **对不上一律整条**——宁可多发，不能拼错（同 transcriptDelta.ts 的规矩）。指纹是 FNV-1a，不是安全用途。
//
// 版本号是一个大数（从当前毫秒时间起算，约 1.7e12）：手机侧必须按 64 位整数或 double 存，别用 32 位 int。
// 为什么这么大：一个键的记录被丢掉（drop / 被挤掉 / 应用重启）后会重建，手机手里还攥着上一世的游标；重建的记录若又从 0 数起，
// 那个旧游标恰好落在新记录的版本范围里，手机就会漏掉游标之前的轮次、悄悄留着旧内容。所以每一世有自己的起点 base
// （= max(当前毫秒, 本进程发出过的最大版本号 + 1)，同一毫秒内重建也不回头），游标不在 [base, ver] 里一律当「上一世的」，从头来。
//
// 轮次 id 对这里是**不透明串**：只比相等，不解析。主进程裁剪时最旧那条可能从 l… 翻成 d…、撞号时带 ~2 后缀，
// 这些在这里都只是「窗口里少了一个 id、多了一个 id」——少的从顺序表消失，多的当新轮次整条发。
//
// 已知限制（接受）：流式对账只比「手机手里的长度 + 那个位置前的 ≤32 个码元」。如果服务端把文字改写成长度够、
// 而 len 之前最后 ≤32 个码元恰好相同的另一段，这里认不出来、会当成「只追加」。流式只会追加，不会这样改写，所以不处理。
import type { PhoneTurn } from './chatView.ts'
import { splitsPair } from '../../shared/textCut.ts'

export const TAIL_END_MAX = 32
export interface TailRef { id: string; len: number; end: string }
export type WireTurn = PhoneTurn | (Omit<PhoneTurn, 'text'> & { text: string; textFrom: number })
export interface SyncOut { ver: number; order: string[]; turns: WireTurn[] }

interface SyncState { base: number; ver: number; seen: Map<string, { h: number; v: number }> }

/** 本进程发出过的最大版本号（所有实例、所有键共用）。新一世的 base 一定比它大 */
let maxIssued = 0

function fnv(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h
}

/** 顺序表（窗口里全部轮次 id）的指纹：条数 + FNV-1a（终审 F2）。chat 回包总带它（`oh`）；手机下次原样带回、对得上就不再发 order——
 *  窗口不动时每拍省掉整张表（80 轮约 1.4 KB，没变的一拍原来就是这张表的大小，比 transcript 那拍的 87 字节大十几倍）。
 *  按 JSON 串算：id 里带什么字符都分得开。不是安全用途；撞了（2^-32）最坏是手机按旧表排到下一次窗口变动 */
export function orderHash(order: readonly string[]): string {
  return order.length.toString(36) + '-' + fnv(JSON.stringify(order)).toString(36)
}

export function parseTail(raw: unknown): TailRef | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  if (typeof r.id !== 'string' || typeof r.end !== 'string' || typeof r.len !== 'number' || !Number.isInteger(r.len) || r.len < 0) return undefined
  if (r.end.length > TAIL_END_MAX || r.end.length > r.len) return undefined
  return { id: r.id, len: r.len, end: r.end }
}

export function createChatSync(maxKeys = 64): { sync(key: string, turns: readonly PhoneTurn[], since: number, tail?: TailRef): SyncOut; drop(key: string): void; accepts(key: string, since: unknown): boolean } {
  // Map 的插入顺序当最近使用顺序：每次用到就删了重插，挤掉时丢最前面（最久没用的）
  const states = new Map<string, SyncState>()
  return {
    sync(key, turns, since, tail) {
      let st = states.get(key)
      if (st) {
        states.delete(key)
        states.set(key, st)
      } else {
        const base = Math.max(Date.now(), maxIssued + 1)
        maxIssued = base
        st = { base, ver: base, seen: new Map() }
        states.set(key, st)
        if (states.size > maxKeys) states.delete(states.keys().next().value as string)
      }
      // 游标不在这一世的版本范围里（上一世的 / 乱填的 / NaN）：从头来
      if (!(since >= st.base && since <= st.ver)) since = 0
      // 手写的 tail 也自己兜一层：end 不能比 len 长（parseTail 已拦，这里不依赖它）
      const tl = tail && tail.end.length <= tail.len ? tail : undefined
      const out: WireTurn[] = []
      for (const t of turns) {
        const h = fnv(JSON.stringify(t))
        let rec = st.seen.get(t.id)
        if (!rec || rec.h !== h) {
          rec = { h, v: ++st.ver }
          if (st.ver > maxIssued) maxIssued = st.ver
          st.seen.set(t.id, rec)
        }
        if (rec.v <= since) continue
        // 手机报的长度正好落在一对代理项中间（它手里那份末尾是半个表情）：不拼，整条发——只发新增那截会以半个表情开头，iOS 整份回包都解不开（终审 F4）
        const append = tl && tl.id === t.id && t.text.length >= tl.len && !splitsPair(t.text, tl.len) && t.text.slice(tl.len - tl.end.length, tl.len) === tl.end
        out.push(append ? { ...t, text: t.text.slice(tl.len), textFrom: tl.len } : t)
      }
      // 窗口外的旧记录别攒着
      const live = new Set(turns.map((t) => t.id))
      for (const id of st.seen.keys()) if (!live.has(id)) st.seen.delete(id)
      return { ver: st.ver, order: turns.map((t) => t.id), turns: out }
    },
    accepts(key, since) {
      const st = states.get(key)
      return typeof since === 'number' && Number.isSafeInteger(since) && !!st && since >= st.base && since <= st.ver
    },
    drop(key) { states.delete(key) }
  }
}
