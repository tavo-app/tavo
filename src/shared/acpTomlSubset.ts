// 严格的逐行 TOML 子集（ACP 通用化 P2f 任务 3 写在 `main/agentChat/acp/managedConfig.ts`，P2g 任务 1 原样挪到这里）：
// 受管配置写盘（main）与声明校验（shared 的 `acpAgentDecl.ts`，`owned` 格式的 `.toml` body）共用同一份判据，免得两边各认一套。
// 纯函数、零 electron、零 node 内置模块；不在子集里一律抛 `TomlSubsetError`（写盘那边在边界上换成 ManagedConfigError('conflict')）。
//
// Kimi 读不了 config.toml 时只记一条诊断、拿空配置继续跑 —— 我们改写后文件若不是合法 TOML，读回再「通过」也是 fail-open。
// 所以整份文件（改写前、读回时）都要落在下面这个子集里，一行不合就拒：
//   空行 / 整行注释 / 表头 `[a.b]` `[[a.b]]`（段是裸键或不含反斜杠的引号键）/ 单行 `键 = 值`（值：基本串、字面串、数、true/false、日期时间、
//   单行内联数组 / 内联表），行尾可有注释；不许三个引号的多行串、续行、不配平的括号、控制字符；数与日期时间按 TOML 1.0 严格认
//   （日期时间按真实日历校验，只认带秒的时间；已知会多拒两种合法写法：不带秒的时间、空格分隔的日期时间，拒了只是这次不起）。最终文件还要过结构检查（`validateTomlSubset(…, true)`）：重复定义、值下面再开表等 TOML 非法写法一律拒。
// smol-toml 重存出来的就是这个子集。

/** 不在子集里（或结构不合法）。message 固定，不带原文 */
export class TomlSubsetError extends Error {
  constructor() {
    super('toml-subset')
    this.name = 'TomlSubsetError'
  }
}

/** 完整键路径各段之间的分隔符（段里不会出现 NUL：parseLine 先拒控制字符） */
export const TOML_SEP = '\u0000'
const bad = (): never => {
  throw new TomlSubsetError()
}
const BARE = /^[A-Za-z0-9_-]+/
const ws = (s: string, i: number): number => {
  while (s[i] === ' ' || s[i] === '\t') i++
  return i
}

/** 键的一段：裸键或不含反斜杠的引号键 */
function parseKeySeg(s: string, i: number): [string, number] {
  const q = s[i]
  if (q === '"' || q === "'") {
    if (s.startsWith(q.repeat(3), i)) return bad()
    const end = s.indexOf(q, i + 1)
    if (end < 0) return bad()
    const seg = s.slice(i + 1, end)
    return seg.includes('\\') ? bad() : [seg, end + 1]
  }
  const m = BARE.exec(s.slice(i))
  return m ? [m[0], i + m[0].length] : bad()
}
/** 点号键 → [段…, 结束下标] */
function parseKeyPath(s: string, i: number): [string[], number] {
  const segs: string[] = []
  for (;;) {
    i = ws(s, i)
    const [seg, j] = parseKeySeg(s, i)
    segs.push(seg)
    i = ws(s, j)
    if (s[i] !== '.') return [segs, i]
    i++
  }
}
// Kimi 的 smol-toml 不开大整数模式：超出 ±(2^53−1) 的整数它读不了，整份配置被丢
const I64_MAX = BigInt(Number.MAX_SAFE_INTEGER)
const I64_MIN = -I64_MAX
const DATE = '(\\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])'
const TIME = '([01]\\d|2[0-3]):([0-5]\\d):([0-5]\\d|60)(?:\\.\\d+)?'
const DATETIME_RE = new RegExp(`^(?:${DATE}(?:[Tt]${TIME}(?:[Zz]|[+-](?:[01]\\d|2[0-3]):[0-5]\\d)?)?|${TIME})`)
const HEX_RE = /^0(?:x[0-9A-Fa-f](?:_?[0-9A-Fa-f])*|o[0-7](?:_?[0-7])*|b[01](?:_?[01])*)/
const NUM_RE = /^[+-]?(?:0|[1-9](?:_?\d)*)(\.\d(?:_?\d)*)?([eE][+-]?\d(?:_?\d)*)?/
/** 标量（数、布尔、日期时间），回结束下标。TOML 1.0：整数无前导零、`_` 只在数字之间、十六进制等不带符号、整数在 ±(2^53−1) 内；日期时间必须是真实存在的日子 */
function parseScalar(s: string, i: number): number {
  const rest = s.slice(i)
  const word = /^(?:true|false|[+-]?(?:inf|nan))/.exec(rest)
  if (word) return i + word[0].length
  const dt = DATETIME_RE.exec(rest)
  if (dt) {
    if (dt[1] !== undefined) {
      const d = new Date(0)
      d.setUTCFullYear(Number(dt[1]), Number(dt[2]) - 1, Number(dt[3]))
      if (d.getUTCMonth() !== Number(dt[2]) - 1 || d.getUTCDate() !== Number(dt[3])) return bad()
    }
    return i + dt[0].length
  }
  const hex = HEX_RE.exec(rest)
  if (hex) {
    const v = BigInt(hex[0].replaceAll('_', ''))
    return v > I64_MAX ? bad() : i + hex[0].length
  }
  const num = NUM_RE.exec(rest)
  if (!num) return bad()
  if (num[1] === undefined && num[2] === undefined) {
    const v = BigInt(num[0].replaceAll('_', ''))
    if (v > I64_MAX || v < I64_MIN) return bad()
  }
  return i + num[0].length
}
/** 一个值，回到它结束的下标 */
function parseValue(s: string, i: number): number {
  const c = s[i]
  if (c === '"') {
    if (s.startsWith('"""', i)) return bad()
    for (let j = i + 1; j < s.length; j++) {
      if (s[j] === '"') return j + 1
      if (s[j] === '\\') {
        const n = s[j + 1]
        if (n === 'u') {
          if (!/^[0-9A-Fa-f]{4}$/.test(s.slice(j + 2, j + 6))) return bad()
          j += 5
        } else if (n === '"' || n === '\\' || n === 'n' || n === 't' || n === 'r') j++
        else return bad()
      }
    }
    return bad()
  }
  if (c === "'") {
    if (s.startsWith("'''", i)) return bad()
    const end = s.indexOf("'", i + 1)
    return end < 0 ? bad() : end + 1
  }
  if (c === '[') {
    i = ws(s, i + 1)
    while (s[i] !== ']') {
      i = ws(s, parseValue(s, i))
      if (s[i] === ',') i = ws(s, i + 1)
      else if (s[i] !== ']') return bad()
    }
    return i + 1
  }
  if (c === '{') {
    i = ws(s, i + 1)
    if (s[i] === '}') return i + 1
    const seen: string[] = []
    for (;;) {
      const [segs, j] = parseKeyPath(s, i)
      const k = segs.join(TOML_SEP)
      // 内联表里键不许重复、也不许一个是另一个的前缀（a = 1 与 a.b = 2）
      if (seen.some((e) => e === k || e.startsWith(k + TOML_SEP) || k.startsWith(e + TOML_SEP))) return bad()
      seen.push(k)
      if (s[j] !== '=') return bad()
      i = ws(s, parseValue(s, ws(s, j + 1)))
      if (s[i] === '}') return i + 1
      if (s[i] !== ',') return bad()
      i = ws(s, i + 1)
    }
  }
  return parseScalar(s, i)
}

export type TomlLine = { kind: 'blank' } | { kind: 'header'; name: string; segs: string[]; array: boolean } | { kind: 'key'; path: string; segs: string[]; inline: boolean }
/** 一行 → 是什么；不在子集里 → 抛 TomlSubsetError。只认空格 / 制表符当空白，行里有控制字符（制表符除外）一律拒 */
export function parseTomlLine(line: string): TomlLine {
  if (/[\u0000-\u0008\u000A-\u001F\u007F]/.test(line)) return bad()
  const s = line.replace(/^[ \t]+|[ \t]+$/g, '')
  if (!s || s.startsWith('#')) return { kind: 'blank' }
  const tail = (i: number): void => {
    i = ws(s, i)
    if (i < s.length && s[i] !== '#') bad()
  }
  if (s[0] === '[') {
    const array = s[1] === '['
    const [segs, i] = parseKeyPath(s, array ? 2 : 1)
    if (s[i] !== ']' || (array && s[i + 1] !== ']')) return bad()
    tail(i + (array ? 2 : 1))
    return { kind: 'header', name: segs.join(TOML_SEP), segs, array }
  }
  const [segs, i] = parseKeyPath(s, 0)
  if (s[i] !== '=') return bad()
  const v = ws(s, i + 1)
  tail(parseValue(s, v))
  return { kind: 'key', path: segs.join(TOML_SEP), segs, inline: s[v] === '{' }
}

type Def = 'table' | 'implicit' | 'dotted' | 'value' | 'inline' | 'aot'
/** 整份文件必须落在子集里；`structure` 再按 TOML 1.0 查结构：表头 / 键重复定义、值下面再开表、点号键隐含的表又被表头定义、`[a]` 与 `[[a]]` 混用…
 *  （对方读到非法 TOML 会丢掉整份配置、拿默认值跑，所以最终要写的文件与读回的文件都要过这一关）。不合 → 抛 TomlSubsetError */
export function validateTomlSubset(lines: readonly string[], structure: boolean): void {
  const defs = new Map<string, Def>()
  let base: string[] = []
  const at = (segs: readonly string[]): string => segs.join(TOML_SEP)
  for (const line of lines) {
    const p = parseTomlLine(line)
    if (!structure || p.kind === 'blank') continue
    if (p.kind === 'header') {
      for (let n = 1; n < p.segs.length; n++) {
        const q = at(p.segs.slice(0, n))
        const d = defs.get(q)
        if (d === undefined) defs.set(q, 'implicit')
        else if (d === 'value' || d === 'inline') bad()
      }
      const d = defs.get(p.name)
      if (p.array) {
        if (d !== undefined && d !== 'aot') bad()
        // 新的一项：它下面之前定义过的全部作废
        for (const k of [...defs.keys()]) if (k.startsWith(p.name + TOML_SEP)) defs.delete(k)
        defs.set(p.name, 'aot')
      } else {
        if (d !== undefined && d !== 'implicit') bad()
        defs.set(p.name, 'table')
      }
      base = p.segs
    } else {
      const full = [...base, ...p.segs]
      for (let n = base.length + 1; n < full.length; n++) {
        const q = at(full.slice(0, n))
        const d = defs.get(q)
        if (d === undefined) defs.set(q, 'dotted')
        else if (d !== 'dotted') bad()
      }
      const f = at(full)
      if (defs.has(f)) bad()
      defs.set(f, p.inline ? 'inline' : 'value')
    }
  }
}

/** 一整段文字是不是落在子集里、结构合法（声明校验用：`owned` 的 `.toml` body）。按 \n 切行（\r\n 先归一） */
export function isTomlSubsetText(text: string): boolean {
  try {
    validateTomlSubset(text.replace(/\r\n/g, '\n').split('\n'), true)
    return true
  } catch (e) {
    if (e instanceof TomlSubsetError) return false
    throw e
  }
}
