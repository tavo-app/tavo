// 说完一句，认出你的词（2026-12-28）。识别模型不支持热词，专有名词会写成同音的别的词，所以在文字上再对一遍。
//
// 词从四处来：自己加的、常见工具名、项目里的文件名、当前对话里反复出现的说法。拿不准就不动，各处的门槛不一样：
//   · 自己加的：读音一样就换（用户明说了要这个写法）；「听成 = 写成」照着换；
//   · 工具名、文件名：拆开念或大小写不对才换；文件名要连后缀一起说；
//   · 对话里的词：至少三个字、出现过两次、声调也一样，而且听到的写法没在对话里出现过。
// 纯函数，词表现建现用，不常驻。
import { PINYIN } from './pinyinTable.ts'

export interface OwnWord { hear?: string; write: string }
export interface WordSources { own: string; files: readonly string[]; chat: string }
interface Phrase { write: string; n: number; clash: boolean }
export interface Words {
  own: OwnWord[]
  /** 去掉大小写和分隔符的写法 → 正式写法；null = 有两种写法，不猜 */
  names: Map<string, string>
  files: Map<string, string | null>
  phrases: Map<string, Phrase>
  chat: string
}

export const OWN_WORDS_MAX = 500
const CHAT_MAX = 20_000
const HAN = /\p{Script=Han}/u
const squash = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function parseOwnWords(raw: string): OwnWord[] {
  const out = new Map<string, OwnWord>()
  for (const line of raw.split('\n')) {
    const at = line.search(/[=＝]/)
    const hear = at < 0 ? undefined : line.slice(0, at).trim()
    const write = (at < 0 ? line : line.slice(at + 1)).trim().slice(0, 60)
    // 一个字的词到处都是，换了必错
    if (!write || hear === '' || [...(hear ?? write)].length < 2) continue
    out.set((hear ?? '') + '=' + write, { ...(hear ? { hear } : {}), write })
    if (out.size >= OWN_WORDS_MAX) break
  }
  return [...out.values()]
}

// ── 读音 ──
let sounds: Map<string, string> | null = null
function soundOf(ch: string): string | undefined {
  if (!sounds) {
    sounds = new Map()
    for (const group of PINYIN.split(' ')) {
      const key = /^[a-z]+\d/.exec(group)![0]
      for (const c of group.slice(key.length)) sounds.set(c, key)
    }
  }
  return sounds.get(ch)
}
/** 平翘舌、前后鼻音不分（自己加的词用）；三个字以上连声调也不看 */
const loose = (sound: string, tone: boolean): string =>
  sound.replace(/^([zcs])h/, '$1').replace(/([ei])ng/, '$1n').replace(tone ? '' : /\d/, '')
const reading = (word: string, f: (s: string) => string): string | null => {
  const parts: string[] = []
  for (const c of word) { const s = soundOf(c); if (!s) return null; parts.push(f(s)) }
  return parts.join(' ')
}
/** 英文念出来像不像：辅音照旧，元音归成几类（cloud 和 Claude 一样，cold 不一样） */
const spoken = (w: string): string => squash(w)
  .replace(/e$/, '').replace(/ph/g, 'f').replace(/ck|c(?![eihy])|q/g, 'k').replace(/c(?=[eiy])/g, 's')
  .replace(/ou|ow|au|aw/g, 'O').replace(/ee|ea|ie/g, 'I').replace(/(.)\1/g, '$1')

// ── 常见工具名 ──
const NAMES = ('TypeScript|JavaScript|GitHub|GitLab|Node.js|Next.js|Nuxt.js|Vue.js|VS Code|Xcode|Tailwind CSS|PostgreSQL|MySQL|SQLite|MongoDB|GraphQL|WebSocket|WebRTC|' +
  'JSON|YAML|HTML|CSS|API|URL|SDK|CLI|LLM|MCP|npm|pnpm|Claude Code|ChatGPT|OpenAI|DeepSeek|Anthropic|Codex|Figma|Vercel|Cloudflare|Docker|Kubernetes|Nginx|' +
  'Ubuntu|macOS|iOS|iPadOS|OAuth|Vite|ESLint|Playwright|Zustand|SwiftUI|Supabase|Firebase|TestFlight|App Store|Electron').split('|')
// 固定的误听。单说 cloud 不算：云也叫 cloud
const HEARD: [RegExp, string][] = [
  [/(?<!google )\b(?:cloud|clod|claw|clawed) code\b/gi, 'Claude Code'],
  [/克劳德\s*code\b/gi, 'Claude Code'], // i18n-allow: 误听表
  [/克劳德/g, 'Claude'], // i18n-allow: 误听表
  [/(?<![A-Za-z])(?:get hub|g?jittub|gittub|gitub|githab)(?![A-Za-z])/gi, 'GitHub'],
  [/\bjason(?=\s*(?:文件|格式|数据|字段|字符串))/gi, 'JSON'] // i18n-allow: 误听表
]
/** 差几个字母（多打、少打、打错各算一个）；首字母不一样、超过 max 的返回 false */
function near(a: string, b: string, max: number): boolean {
  if (a === b || Math.abs(a.length - b.length) > max || a[0] !== b[0]) return false
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length] <= max
}
/** 长词错两个字母还认得出；短词只容一个。复数不算听错 */
const misheard = (said: string, key: string): boolean => near(said, key, key.length >= 10 ? 2 : 1) && said !== key + 's'

// ── 对话里的说法 ──
// 含这些字的一律不收：换一个就是另一个意思（他 / 她、哪 / 那、买 / 卖、数字），或者只是虚词
const RISKY = /[的地得了着过是不没有在再和跟与或就也都还把被给让向从对这那哪他她它我你您们个之其谁几两一二三四五六七八九十百千万亿零半左右上下前后里外大小多少买卖进出来去开关加减有无未已非做作坐吗吧呢啊嘛]/u // i18n-allow: 词表
/** 每个词从哪儿开始（含结尾）：说法的两头都要落在词的边上，「音乐节构成」里的「音乐节构」不算一个说法 */
let cutter: Intl.Segmenter | null = null
function edgesOf(run: string): Set<number> {
  cutter ??= new Intl.Segmenter('zh', { granularity: 'word' })
  const out = new Set([run.length])
  for (const s of cutter.segment(run)) out.add(s.index)
  return out
}
function phrasesOf(chat: string): Map<string, Phrase> {
  const out = new Map<string, Phrase>()
  for (const run of chat.match(/\p{Script=Han}{3,}/gu) ?? []) {
    const edges = edgesOf(run)
    for (let i = 0; i + 3 <= run.length; i++) {
      if (!edges.has(i)) continue
      for (let n = 3; n <= 6 && i + n <= run.length; n++) {
        const write = run.slice(i, i + n)
        if (RISKY.test(write[n - 1]) || (n === 3 && RISKY.test(write))) break
        if (!edges.has(i + n)) continue
        const key = reading(write, (s) => s)
        if (!key) break
        const old = out.get(key)
        if (!old) out.set(key, { write, n: 1, clash: false })
        else if (old.write === write) old.n++
        else old.clash = true
      }
    }
  }
  return out
}

export function buildWords(src: WordSources): Words {
  const chat = src.chat.slice(-CHAT_MAX)
  const names = new Map(NAMES.map((n) => [squash(n), n]))
  // 对话里两次以上、中间有大写的词（SenseVoice、WebSocket 这类，不会是普通英文）
  const seen = new Map<string, number>()
  for (const w of chat.match(/\b[A-Za-z]+[a-z][A-Z][A-Za-z]+\b/g) ?? []) seen.set(w, (seen.get(w) ?? 0) + 1)
  for (const [w, n] of seen) if (n >= 2 && w.length >= 8 && !names.has(squash(w))) names.set(squash(w), w)
  const files = new Map<string, string | null>()
  for (const f of src.files) {
    const dot = f.lastIndexOf('.')
    if (dot < 2 || !/^[\w.-]+$/.test(f)) continue
    const key = squash(f.slice(0, dot)) + '.' + f.slice(dot + 1).toLowerCase()
    files.set(key, files.has(key) && files.get(key) !== f ? null : f)
  }
  return { own: parseOwnWords(src.own), names, files, phrases: phrasesOf(chat), chat }
}

/** 连着的英文词（最多 5 个），从长到短试；find 返回新写法就换掉 */
function eachLatin(text: string, find: (joined: string, raw: string, count: number) => string | null | undefined): string {
  // 网址、路径、命令参数里的不碰（前后贴着 / _ : - @ 之类）
  return text.replace(/(?<![\w/:@.=&?-])[A-Za-z][A-Za-z0-9]*(?:[ ._-]?[A-Za-z0-9]+)*(?![\w/:@=&]|-\w)/g, (run) => {
    const words = [...run.matchAll(/[A-Za-z0-9]+/g)]
    let out = '', at = 0
    for (let i = 0; i < words.length; i++) {
      for (let n = Math.min(5, words.length - i); n > 0; n--) {
        const from = words[i].index, to = words[i + n - 1].index + words[i + n - 1][0].length
        const raw = run.slice(from, to), next = find(squash(raw), raw, n)
        if (!next || next === raw) continue
        out += run.slice(at, from) + next; at = to; i += n - 1
        break
      }
    }
    return out + run.slice(at)
  })
}

const EXT = /([A-Za-z][A-Za-z0-9]*(?:[ _-][A-Za-z0-9]+){0,5})\s*(?:点|\bdot?\b|\.)\s*([A-Za-z][A-Za-z0-9]{0,5})(?![A-Za-z0-9])/gi // i18n-allow: 识别「点 tsx」这种念法
function fixFiles(text: string, files: Words['files']): string {
  if (!files.size) return text
  return text.replace(EXT, (all, stem: string, ext: string) => {
    const words = [...stem.matchAll(/[A-Za-z0-9]+/g)]
    for (let i = 0; i < words.length; i++) {
      const hit = files.get(squash(stem.slice(words[i].index)) + '.' + ext.toLowerCase())
      if (hit) return stem.slice(0, words[i].index) + hit
    }
    return all
  })
}

function fixPhrases(text: string, words: Words): string {
  if (!words.phrases.size) return text
  return text.replace(/\p{Script=Han}{3,}/gu, (run) => {
    const edges = edgesOf(run)
    let out = ''
    for (let i = 0; i < run.length;) {
      let took = 0
      for (let n = edges.has(i) ? Math.min(6, run.length - i) : 0; n >= 3; n--) {
        if (!edges.has(i + n)) continue
        const said = run.slice(i, i + n)
        const key = reading(said, (s) => s), hit = key ? words.phrases.get(key) : undefined
        if (!hit || hit.clash || hit.n < 2 || hit.write === said || words.chat.includes(said)) continue
        if ([...said].some((c, k) => c !== hit.write[k] && (RISKY.test(c) || RISKY.test(hit.write[k])))) continue
        out += hit.write; took = n
        break
      }
      if (!took) { out += run[i]; took = 1 }
      i += took
    }
    return out
  })
}

function fixOwn(text: string, own: OwnWord[]): string {
  for (const { hear, write } of own) {
    if (hear) {
      const edge = (c: string, side: string): string => (/\w/.test(c) ? side : '')
      text = text.replace(new RegExp(edge(hear[0], '\\b') + escape(hear) + edge(hear.at(-1)!, '\\b'), 'gi'), () => write)
      continue
    }
    if ([...write].every((c) => HAN.test(c))) {
      const f = (s: string): string => loose(s, write.length < 3)
      const want = reading(write, f)
      if (!want) continue
      let out = ''
      for (let i = 0; i < text.length;) {
        const said = text.slice(i, i + write.length)
        if (said.length === write.length && said !== write && reading(said, f) === want) { out += write; i += write.length } else out += text[i++]
      }
      text = out
    } else if (/^[\w .+#-]+$/.test(write)) {
      const key = squash(write), sound = spoken(write)
      if (key.length < 3) continue
      text = eachLatin(text, (joined, _raw, n) =>
        joined === key || (n === 1 && ((joined.length >= 4 && spoken(joined) === sound) || (key.length >= 7 && misheard(joined, key)))) ? write : null)
    }
  }
  return text
}

export function fixWords(said: string, words: Words): string {
  let s = fixPhrases(said, words)
  for (const [heard, write] of HEARD) s = s.replace(heard, write)
  s = fixFiles(s, words.files)
  s = eachLatin(s, (joined, raw, n) => {
    if (words.files.size && /\.\w+$/.test(raw)) return null
    const hit = words.names.get(joined)
    if (hit) return hit
    if (n > 1 || joined.length < 8) return null
    for (const [key, write] of words.names) if (key.length >= 8 && misheard(joined, key)) return write
    return null
  })
  return fixOwn(s, words.own)
}
