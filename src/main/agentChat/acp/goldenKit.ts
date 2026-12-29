// 金样测试工具（ACP 通用化 P0「拆」：拆之前录，拆的每一步都拿它比）。
//
// **只给测试用**：不 import electron，产品代码不许引用它（放在 src/main 照 `explicitTransportTestKit.ts`、
// `queueTestKit.ts` 的先例 —— 产品代码不 import 就不会进包）。node 的去类型模式不支持参数属性和 enum，
// 纯类型的 import 一律写 `import type`。
//
// ── 为什么金样存「文本」、按字符串比（plan-review-1 M1）────────────────────────
//   · vm 里造的对象和从 JSON 读回来的对象原型不同，deepStrictEqual 必判不等；
//   · 值为 undefined 的键录制时被 JSON 丢掉，比对时实际值里还带着；
//   · deepStrictEqual 不比键序，而「报文一个字节都不能变」要比的恰恰包括键序。
// 所以一律 `toGoldenText` 成文本、`maskGolden` 遮罩之后落盘，比对时比字符串。协议层金样比的是
// `fakeAcpProc().rawFrames` —— 写给进程的原始行，不是解析之后的对象。
//
// ── 录制模式写完要让用例失败（plan-review-1 S8）──────────────────────────────
// 谁的 shell 里残留了 `ACP_GOLDEN_RECORD=1` 去跑全量检查，录制模式要是算通过，金样被整份重写还全绿，
// 行为变化就这么混进去了。所以录完一律失败；再用 `assertNoStaleSections` 查「金样里有、这次没比到」的 section。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

import type { AcpProcess } from './transport.ts'

// ── 假进程 ──────────────────────────────────────────────────────────────────

export interface FakeAcpProc {
  proc: AcpProcess
  /** `write(line)` 收到的原样字符串，按换行切开、去掉空行；某次写入没以换行结尾时，最后那段带上
   *  `<无换行结尾>` 标记。**金样比的是它** */
  rawFrames: string[]
  /** 同一批行解析之后的样子。**只给测试驱动剧本用**（按 method 找 id 回话），不进金样 */
  frames: Record<string, unknown>[]
  /** 给我们发出的最后一条 `method` 请求回一个 result */
  reply(method: string, result: unknown): void
  /** 给我们发出的最后一条 `method` 请求回一个 JSON-RPC error */
  replyError(method: string, error: { code?: number; message?: string; data?: unknown }): void
  /** 喂一条服务端的通知 / 请求 */
  push(obj: Record<string, unknown>): void
  /** 喂一块 stderr 原文（旁路信号 `selfRunSignal` 走的就是它） */
  stderr(chunk: string): void
  exit(code?: number | null): void
  /** `kill()` 被调用的次数 */
  kills: number
}

/** 一次写入没以换行结尾时，标在最后那段后面（JSON 行不可能以它结尾，不会和真内容混） */
const NO_TRAILING_NEWLINE = '<无换行结尾>'

/** 照 `acp/transport.test.ts` 的 `fakeProc()` 写的假 ACP 进程：我们写进去的每一行它都原样记下，
 *  测试再按剧本把响应喂回去。**它刻意不实现 ACP 的语义** —— 一实现就成了「我们对协议的理解」
 *  在自己跟自己对答，那种金样全绿也说明不了什么。 */
export function fakeAcpProc(): FakeAcpProc {
  const rawFrames: string[] = []
  const frames: Record<string, unknown>[] = []
  let onLine: ((line: string) => void) | null = null
  let onExit: ((code: number | null, signal: string | null) => void) | null = null
  let onStderr: ((chunk: string) => void) | null = null
  const last = (method: string): Record<string, unknown> | undefined => [...frames].reverse().find((m) => m.method === method)
  /** `raw` 进 rawFrames（金样比的就是它）；`text` 解析得了就进 frames，给剧本按 method 找 id */
  const record = (raw: string, text: string): void => {
    rawFrames.push(raw)
    try {
      frames.push(JSON.parse(text) as Record<string, unknown>)
    } catch {
      // 不是 JSON 的行原样留在 rawFrames 里（金样照比）；它驱动不了剧本，不进 frames。
      // 这里绝不能抛：transport 的 send() 会把 write 抛错当成「进程正在退出」吞掉，假进程就改了被测行为
    }
  }
  const f: FakeAcpProc = {
    rawFrames,
    frames,
    kills: 0,
    proc: {
      write(line) {
        const lines = line.split('\n')
        // 最后一个 \n 之后的那段。写入以 \n 结尾时它是空串；不是空串 = 这次写入没以换行结尾。
        // ACP stdio 按换行分帧，行尾的 \n 是 transport 自己拼的，少了它 omp 一帧都读不到 ——
        // 所以把这一段带上标记记进去，金样才看得出来（复核第 1 轮 Important 1）
        const tail = lines.pop() ?? ''
        for (const l of lines) if (l.trim()) record(l, l)
        if (tail) record(`${tail}${NO_TRAILING_NEWLINE}`, tail)
      },
      onLine(cb) {
        onLine = cb
      },
      onStderr(cb) {
        onStderr = cb
      },
      onExit(cb) {
        onExit = cb
      },
      kill() {
        f.kills++
      }
    },
    reply(method, result) {
      const req = last(method)
      assert.ok(req, `还没发过 ${method}`)
      onLine?.(JSON.stringify({ jsonrpc: '2.0', id: req.id, result }))
    },
    replyError(method, error) {
      const req = last(method)
      assert.ok(req, `还没发过 ${method}`)
      onLine?.(JSON.stringify({ jsonrpc: '2.0', id: req.id, error }))
    },
    push: (obj) => onLine?.(JSON.stringify(obj)),
    stderr: (chunk) => onStderr?.(chunk),
    exit: (code = 0) => onExit?.(code, null)
  }
  return f
}

// ── 遮罩 ────────────────────────────────────────────────────────────────────

export interface GoldenRoots {
  userData?: string
  home?: string
  resources?: string
  tmp?: string
}

const ROOT_MARKS: readonly (readonly [keyof GoldenRoots, string])[] = [
  ['userData', '<UD>'],
  ['home', '<HOME>'],
  ['resources', '<RES>'],
  ['tmp', '<TMP>']
]
const SECRET_KEY = /TOKEN|LEASE|SECRET/

/** 扫描时一层对象的状态（数组那一层记 null）。键、值都存原文（带引号）。 */
interface ObjectScan {
  /** 下一个字符串是键 */
  expectKey: boolean
  /** 读到了键、它的值还没读完 */
  key: string | null
  /** 本对象 "name" 的字符串值 */
  name: string | null
  /** 本对象 "value" 的字符串值在原文里的位置 [起, 止) */
  value: [number, number] | null
}

/** 把 text 当 JSON 扫一遍，找出要换成 `"<SECRET>"` 的字符串值的位置。只认字符串、括号与逗号：
 *  字符串整段跳过（里面的括号、引号不算），所以键序、空白、缩进都不影响结果。 */
function secretSpans(text: string): [number, number][] {
  const spans: [number, number][] = []
  const stack: (ObjectScan | null)[] = []
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    const top = stack.length ? stack[stack.length - 1] : null
    if (c === '"') {
      const start = i
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++
      if (!top) continue // 顶层或数组里的字符串：不是任何键的值
      if (top.expectKey) {
        top.key = text.slice(start, i + 1)
        top.expectKey = false
        continue
      }
      if (top.key === null) continue
      if (SECRET_KEY.test(top.key)) spans.push([start, i + 1])
      if (top.key === '"name"') top.name = text.slice(start, i + 1)
      else if (top.key === '"value"') top.value = [start, i + 1]
      top.key = null
    } else if (c === '{') {
      stack.push({ expectKey: true, key: null, name: null, value: null })
    } else if (c === '[') {
      stack.push(null)
    } else if (c === '}' || c === ']') {
      const closed = stack.pop()
      if (closed?.name && closed.value && SECRET_KEY.test(closed.name)) spans.push(closed.value)
      const parent = stack.length ? stack[stack.length - 1] : null
      if (parent) parent.key = null // 嵌套的值读完了，这个成员结束
    } else if (c === ',' && top) {
      top.expectKey = true
      top.key = null
    }
  }
  return spans
}

/** 只做字符串替换，别的一个字都不动 —— 遮多了，金样就比不出真实差异：
 *    · 键名匹配 `/TOKEN|LEASE|SECRET/` 的字符串值换成 `"<SECRET>"`；
 *    · 同一个对象里 `name` 的值匹配它时，那个对象的 `value`（字符串）也换成 `"<SECRET>"` ——
 *      ACP 的 MCP 条目里 env 是 `[{ name, value }]` 数组，密钥名不在键上；
 *    · 给了的目录前缀按长度从长到短换成 `<UD>` / `<HOME>` / `<RES>` / `<TMP>`（启动金样里它们互相嵌套，
 *      短的先换会把 `<UD>` 换成 `<HOME>/…`）。
 *  前两条按 JSON 结构找；嵌在字符串里的 JSON（例如协议层的 rawFrames）不往里看。 */
export function maskGolden(text: string, roots: GoldenRoots): string {
  let out = text
  let previous = Infinity
  for (const [start, end] of secretSpans(text).sort((a, b) => b[0] - a[0])) {
    if (start === previous) continue // 同一个值只换一次
    out = `${out.slice(0, start)}"<SECRET>"${out.slice(end)}`
    previous = start
  }
  const prefixes = ROOT_MARKS.flatMap(([name, mark]) => {
    const prefix = roots[name]
    return prefix ? [[prefix, mark] as const] : []
  }).sort((a, b) => b[0].length - a[0].length)
  for (const [prefix, mark] of prefixes) out = out.split(prefix).join(mark)
  return out
}

// ── 成文本 ──────────────────────────────────────────────────────────────────

/** 金样的唯一序列化：键序照实际对象、undefined 的键丢掉、函数记成 `'<fn>'`，vm 里造的对象与普通对象一样。 */
export function toGoldenText(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => (typeof v === 'function' ? '<fn>' : v), 2)
}

/** 进程内对象的键按名字排好序（递归）；数组的顺序不动，元素各自递归。
 *
 *  **只给「进程内对象」的金样用**（接线金样：会话层交给启动器的输入、桩收到的参数）—— 这些对象的键序对行为没有影响，
 *  照实际键序比，会逼着拆分照抄偶然的键序。协议层金样比的是写上线的原始报文，键序就是字节，**不许**过它。
 *  只排普通对象（`[object Object]`，vm 里造的也算）；数组照原样排位；Date / Map / Promise 之类原样留给 JSON 处理；
 *  函数与 undefined 原样留着，交给 `toGoldenText` 记成 `'<fn>'` / 丢掉。 */
export function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep)
  if (value === null || typeof value !== 'object' || Object.prototype.toString.call(value) !== '[object Object]') return value
  const record = value as Record<string, unknown>
  return Object.fromEntries(
    Object.keys(record)
      .sort()
      .map((key) => [key, sortKeysDeep(record[key])])
  )
}

// ── 录 / 比 ─────────────────────────────────────────────────────────────────

interface GoldenFile {
  _source?: string
  golden: Record<string, string>
}

function readGolden(file: URL): GoldenFile {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as GoldenFile
}

/** 比的是**字符串**。`ACP_GOLDEN_RECORD=1` 时只把这一节写进金样（别的节与 `_source` 原样保留），写完让用例失败；
 *  否则 `assert.equal(actualText, golden[section])`。 */
export function goldenCompare(file: URL, section: string, actualText: string): void {
  if (process.env.ACP_GOLDEN_RECORD === '1') {
    const doc: GoldenFile = fs.existsSync(file) ? readGolden(file) : { golden: {} }
    doc.golden = { ...doc.golden, [section]: actualText }
    fs.writeFileSync(file, JSON.stringify(doc, null, 2) + '\n')
    assert.fail(`已录 ${section}，去掉 ACP_GOLDEN_RECORD 再跑；不是有意改 omp 的行为，就用 git checkout -- ${fileURLToPath(file)} 丢掉重写的金样`)
  }
  const golden = readGolden(file).golden ?? {}
  assert.ok(Object.hasOwn(golden, section), `金样里没有 ${section}（要录就带 ACP_GOLDEN_RECORD=1 跑一次）`)
  assert.equal(actualText, golden[section])
}

/** 金样里有、但这次一节都没比到的 section 判失败（场景删了、旧金样还留着）。`seen` 由调用方记。 */
export function assertNoStaleSections(file: URL, seen: string[]): void {
  const stale = Object.keys(readGolden(file).golden ?? {}).filter((section) => !seen.includes(section))
  assert.deepEqual(stale, [], `金样里有这次没比到的 section（场景删了就从金样里删掉它）：${stale.join(', ')}`)
}

// ── P1 握手实录与配置项（P2a 通用协议层的测试共用：translator.generic / transport.generic）─────────────

/** P1 握手探针录下的一家（`docs/verification/acp-p1/2026-12-01/handshake/<id>.json`）里测试会读到的几处；其余字段不声明 */
export interface P1Handshake {
  sessionNew: {
    response: {
      result?: { configOptions?: Record<string, unknown>[] }
      error?: { code: number; message: string; data: unknown }
    }
  }
  notifications?: { params: { update: { sessionUpdate: string } } }[]
}

/** 读 P1 握手实录原文（只读，不缓存：每次给一份新对象，调用方随便改） */
export function p1Handshake(id: string): P1Handshake {
  return JSON.parse(fs.readFileSync(new URL(`../../../../docs/verification/acp-p1/2026-12-01/handshake/${id}.json`, import.meta.url), 'utf8')) as P1Handshake
}

/** 那一家 session/new 回包里的 configOptions（P1 里只有 opencode 带了）；没有就断言失败，不回空数组冒充 */
export function p1ConfigOptions(id: string): Record<string, unknown>[] {
  const got = p1Handshake(id).sessionNew.response.result?.configOptions
  assert.ok(got, `${id}.json 的 session/new 回包里没有 configOptions`)
  return got
}

/** 那一家 session/new 的报错原文；回包不是报错就断言失败 */
export function p1HandshakeError(id: string): { code: number; message: string; data: unknown } {
  const got = p1Handshake(id).sessionNew.response.error
  assert.ok(got, `${id}.json 的 session/new 回包不是报错`)
  return got
}

/** 一个 select 型配置项（schema 1.35.0 的 SessionConfigOption）；`category` 不给就是没写类别；选项名是取值的大写 */
export function selectOption(id: string, category: string | undefined, currentValue: string, values: string[]): Record<string, unknown> {
  return {
    id,
    name: id,
    ...(category ? { category } : {}),
    type: 'select',
    currentValue,
    options: values.map((v) => ({ value: v, name: v.toUpperCase() }))
  }
}
