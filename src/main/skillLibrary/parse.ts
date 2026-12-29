// 解析 SKILL.md 的 frontmatter，只取 name / description 两个字段。
//
// **不是完整 YAML 解析器**——那是故意的。真实的 SKILL.md 只用得到两种形态：
//   name: xxx                    单行标量
//   description: >               折叠块标量（长描述几乎都这么写，见本仓库
//     一段可能很长的话…            .claude/skills/agent-onboarding/SKILL.md）
// 按这个子集实现，认不出的形态一律降级返回 null，不抛错——调用方（skillLibrary/index.ts）
// 会在 name 缺失时回落成目录名。这份文件不碰 fs/electron，node --test 直接加载。

export interface ParsedSkillMeta {
  name: string | null
  description: string | null
}

function unquote(s: string): string {
  const t = s.trim()
  if (t.length >= 2) {
    // 双引号：额外把 \"、\\、\n 还原成 "、\、真实换行字符——仅这三种转义，够用来跟
    // applySkillMetaEdit/toYamlScalar 写回的值做字节级往返，不是完整 YAML 转义集。
    // 用一个带分组的正则单次扫描（而不是三次独立 .replace）：每次匹配恰好"一个反斜杠 +
    // 紧跟的一个字符"这一对,原地替换,再从匹配结束的地方继续往后扫——这样像
    // `\\n`（转义反斜杠 + 字面字母 n，不是换行）这种序列,第一个反斜杠会先和它后面那个
    // 反斜杠配成一对被还原成单个 \，光标移到字母 n 之后，n 不会被second 当作独立的
    // \n 换行转义再处理一次；顺序颠倒（比如先全局替换字面 "\n" 再处理 "\\"）就会把这类
    // 本不该变的序列错误地拆成换行，是这个函数专门要防的往返 bug。
    if (t.startsWith('"') && t.endsWith('"')) {
      return t.slice(1, -1).replace(/\\(["\\n])/g, (_, c: string) => (c === 'n' ? '\n' : c))
    }
    if (t.startsWith("'") && t.endsWith("'")) {
      return t.slice(1, -1)
    }
  }
  return t
}

/**
 * 读一个折叠/字面块标量（`description:` 后面跟 `>` 或 `|` 开头的多行缩进文本）。
 *
 * 缩进基准取块内第一行非空行的缩进量；遇到缩进比它浅的行（或文件结束）就收尾。
 * 折叠（`>`）把内部的换行压成空格——真实文件里这只是给面板一行预览用，
 * 不需要严格区分 YAML 折叠标量的段落规则（空行=段落分隔那一套），
 * 一律拍平成单行更适合列表展示。
 */
function readBlockScalar(lines: string[], start: number, folded: boolean): { text: string; next: number } {
  let i = start
  while (i < lines.length && lines[i].trim() === '') i++
  if (i >= lines.length) return { text: '', next: i }
  const indent = lines[i].match(/^\s*/)?.[0].length ?? 0
  if (indent === 0) return { text: '', next: start } // 下一行没有缩进，说明这个块标量其实是空的

  const collected: string[] = []
  while (i < lines.length) {
    const line = lines[i]
    if (line.trim() === '') {
      collected.push('')
      i++
      continue
    }
    const lineIndent = line.match(/^\s*/)?.[0].length ?? 0
    if (lineIndent < indent) break
    collected.push(line.slice(indent))
    i++
  }
  while (collected.length && collected[collected.length - 1] === '') collected.pop()

  const text = folded ? collected.join(' ').replace(/\s+/g, ' ').trim() : collected.join('\n').trim()
  return { text, next: i }
}

/** 解析一份 SKILL.md 全文，只要 frontmatter 里的 name / description。
 *  没有 frontmatter（缺开头/结尾的 `---`）→ 两个字段都是 null，不抛错。
 *
 *  **围栏那两行容忍行尾空白**（`---` 后面跟空格 / 制表符）：不容忍的话结尾围栏匹配不上，
 *  懒惰匹配会一路跑到正文里的下一个 `---`，把正文行当成 frontmatter —— 随后 `applySkillMetaEdit`
 *  会去改那些正文行（SKILL.md 里写 `description:` 讲字段用法很常见），正文就被改没了。
 *  渲染层的 `editor/frontmatter.ts` 本来就容忍 `---[ \t]*`，两边口径必须一致。
 *  2026-11-13 发 0.4.149 的分发前审查抓到。 */
export function parseSkillFrontmatter(raw: string): ParsedSkillMeta {
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(raw)
  if (!m) return { name: null, description: null }

  const lines = m[1].split(/\r?\n/)
  let name: string | null = null
  let description: string | null = null

  for (let i = 0; i < lines.length; i++) {
    const kv = /^(\w[\w-]*)\s*:\s*(.*)$/.exec(lines[i])
    if (!kv) continue
    const [, key, rest] = kv
    if (key === 'name') {
      const v = unquote(rest)
      if (v) name = v
      continue
    }
    if (key === 'description') {
      const trimmed = rest.trim()
      if (trimmed === '>' || trimmed === '>-' || trimmed === '>+' || trimmed === '|' || trimmed === '|-' || trimmed === '|+') {
        const { text, next } = readBlockScalar(lines, i + 1, trimmed.startsWith('>'))
        description = text
        i = next - 1
      } else {
        description = unquote(trimmed)
      }
    }
  }

  return { name, description }
}

/** 把一个纯字符串值变成可以安全写进 `key: <value>` 这一行的 YAML 标量文本。
 *
 * 需要加引号的情况：含 `: `（会被误读成下一个 key）、含 `#`（会被当注释起点）、
 * 以 YAML 特殊字符开头、首尾有被 trim 掉的空白、空字符串、含字面换行符
 * （这是本函数的 frontmatter 块是逐行扫描的，一个未转义的裸换行会把值拆成
 * "新的一行"，被当成一条独立的 `key: value` 甚至伪造出调用方没传过的字段——
 * 这正是 Task 1 评审揪出来的 load-bearing bug：改 description 时用户随手按个
 * Enter，就能在写回的文件里"长出"一条假字段，覆盖它后面本来存在的真字段）。
 * 固定用双引号包——比单引号的"两个单引号转义一个"规则简单，只需转义内部的
 * `\`、`"`，以及把真实换行字符转成 YAML 标准的 `\n` 转义序列（两个字符：
 * 反斜杠 + 字母 n，不是插入真的换行字节）。转义顺序固定：先转义已有的反斜杠，
 * 再转义引号，最后才转义换行——换行转义会新产生一个反斜杠字符，如果排在
 * 反斜杠转义之前，这个新反斜杠会被第二次误处理成"用户原来就有的反斜杠"而被
 * 再转义一次，结果多出一层反斜杠。配套的 `unquote()` 用单次正则扫描把这三种
 * 转义还原回原值，保证写入再读出是同一个值（含值内任意位置、任意数量的换行）。
 *
 * 判断条件在原有几条之后又加宽了一轮（评审实测用严格 YAML 解析器——不是本文件这套宽松的
 * 正则解析器——读写出来的内容发现的）：以 `:` 结尾（`Use when:` 这种英文句尾带冒号的值，
 * 严格解析器直接报错）；以 `?`/`,`/`-`/`[`/`]`/`{`/`}` 开头（`?`/`,` 开头报错；`-` 开头会被
 * 当成列表项；`[`/`{` 开头会被解析成列表/字典而不是字符串）；裸标量形如
 * `true`/`false`/`yes`/`no`/`on`/`off`/`null`/`~`、整数/小数、`YYYY-MM-DD` 日期
 * （严格解析器会把它们解析成布尔/空值/数字/日期类型，不是字符串）。多加引号永远安全——
 * `unquote()` 的反转义逻辑不用因此变。 */
function toYamlScalar(value: string): string {
  // **先把别的换行归一成 `\n`，再把其余控制字符丢掉。** 原因两条：
  //  · 只认 `\n` 的话，粘进来一段 CR 换行（或 U+2028 / U+2029 / U+0085）的文字会被当成「单行」写成裸标量，
  //    而 YAML 解析器把这些都当换行 —— `A<CR>allowed-tools:<CR>  - Bash` 于是被解析出一个**伪造的
  //    `allowed-tools` 字段**、description 只剩 `A`；面板按 `\r?\n` 切，照旧显示全文，所以看不出来。
  //  · 制表符：`:` 后面跟制表符和跟空格一样会被当成「键: 值」的分隔符，裸标量里带制表符也不保险 ——
  //    所以**有制表符就加引号**（双引号标量里制表符是合法字符，原样留着，不丢用户的内容）。
  //  · ESC 这类其余 C0 控制字符在裸标量和双引号标量里**都不合法**（从终端里拷文字很容易带上），
  //    写进去整份 frontmatter 就解析不了、技能直接加载不了 —— 这些只能丢掉。
  //  `unquote()` 只认 `\\` / `\"` / `\n` 三种转义，所以这里不能发明 `\r` / `\t` / `\xNN`——
  //  归一 + 丢掉是唯一能原样往返的办法。2026-11-13 发 0.4.149 的分发前审查抓到（91a714c11 那次只修了 `\n`）。
  // eslint-disable-next-line no-control-regex
  const raw = value.replace(/\r\n?|\u2028|\u2029|\u0085/g, '\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
  const v = raw.trim()
  const needsQuote =
    v === '' ||
    v !== raw ||
    v.includes('\n') ||
    /:[ \t]|#/.test(v) ||
    /\t/.test(v) ||
    /^[>|*&!%@`"'?,\-[\]{}:]/.test(v) ||
    /:$/.test(v) ||
    /^(?:true|false|yes|no|on|off|null|~|[-+]?\d+(?:\.\d+)?|\d{4}-\d{2}-\d{2})$/i.test(v)
  if (!needsQuote) return v
  return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`
}

export type MetaEditResult = { ok: true; content: string } | { ok: false; error: 'no_frontmatter' }

/**
 * 只替换 frontmatter 里的 `name`/`description` 字段值，正文（frontmatter 围栏之后的一切）
 * 原样原封不动地拼回去；frontmatter 里没传进 `edits` 的其余字段也原样保留（不解析、不重写它们所在的行）。
 *
 * 纯函数：不碰 fs，不碰 electron。调用方负责读文件拿到 `raw`、拿到 `content` 后自己写回磁盘。
 */
export function applySkillMetaEdit(
  raw: string,
  edits: { name?: string; description?: string }
): MetaEditResult {
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(raw)
  if (!m) return { ok: false, error: 'no_frontmatter' }

  const lines = m[1].split(/\r?\n/)
  let nameStart = -1
  let nameEnd = -1
  let descStart = -1
  let descEnd = -1

  for (let i = 0; i < lines.length; i++) {
    const kv = /^(\w[\w-]*)\s*:\s*(.*)$/.exec(lines[i])
    if (!kv) continue
    const [, key, rest] = kv
    if (key === 'name') {
      nameStart = i
      nameEnd = i + 1
      continue
    }
    if (key === 'description') {
      const trimmed = rest.trim()
      if (trimmed === '>' || trimmed === '>-' || trimmed === '>+' || trimmed === '|' || trimmed === '|-' || trimmed === '|+') {
        const { next } = readBlockScalar(lines, i + 1, trimmed.startsWith('>'))
        descStart = i
        descEnd = next
        i = next - 1
      } else {
        descStart = i
        descEnd = i + 1
      }
    }
  }

  const replacements: { start: number; end: number; line: string }[] = []
  const appended: string[] = []

  if (edits.name !== undefined) {
    const line = `name: ${toYamlScalar(edits.name)}`
    if (nameStart >= 0) replacements.push({ start: nameStart, end: nameEnd, line })
    else appended.push(line)
  }
  if (edits.description !== undefined) {
    const line = `description: ${toYamlScalar(edits.description)}`
    if (descStart >= 0) replacements.push({ start: descStart, end: descEnd, line })
    else appended.push(line)
  }

  // 从后往前替换，这样前面区间的行号不会被后面的 splice 打乱。
  replacements.sort((a, b) => b.start - a.start)
  let newLines = lines.slice()
  for (const { start, end, line } of replacements) {
    newLines.splice(start, end - start, line)
  }
  newLines = newLines.concat(appended)

  // 把开头 `---` + 换行、结尾换行 + `---` + 换行这两段原样结构保留下来（直接从 m[0] 切片，
  // 不自己重新拼 `---`），中间替换成新的 frontmatter 文本；m[0] 之后的部分（body）一字不动。
  const innerLen = m[1].length
  const prefixLen = m[0].startsWith('---\r\n') ? 5 : 4
  const prefix = m[0].slice(0, prefixLen)
  const suffix = m[0].slice(prefixLen + innerLen)
  const content = prefix + newLines.join('\n') + suffix + raw.slice(m[0].length)

  return { ok: true, content }
}
