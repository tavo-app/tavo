// 一条工具调用 → 「做什么 + 对什么」。各家 agent 报的样子不一样（Claude 给工具名和参数，Codex 给条目类型、命令外面套一层 shell，
// omp / 通用 ACP 给模型写的一句意图），这里收成同一套动作，电脑、主进程、手机都用它。
//
// 三条规矩：
//   · **不落盘、每次现算**：旧对话照样认得出来，改了规则也不会和存档里的旧结论打架。
//   · **不改 `ExecItem.kind`**：命令改文件的对比（shellDiff）和「本次修改」（turnModified）拿它判断算不算写入。
//   · 认不出就是 'tool'，把原来的标签原样当对象；不猜。
import type { ChatToolInfo, ExecKind } from './agentChat'

export type ExecAct =
  | 'read' | 'search' | 'web' | 'image' | 'edit' | 'write' | 'create' | 'delete' | 'run' | 'test' | 'check' | 'build' | 'install'
  | 'git' | 'commit' | 'push' | 'agent' | 'assign' | 'skill' | 'wait' | 'ask' | 'plan' | 'message' | 'compact' | 'mcp' | 'tool'

export interface ExecAction {
  act: ExecAct
  /** 对象：文件名、搜索词、命令、说明。空串 = 说不出 */
  target: string
  /** 后面还有几个同类对象（一次改了好几个文件） */
  more?: number
}
export interface ExecActionInput {
  label: string
  detail: string
  kind?: ExecKind
  tool?: ChatToolInfo
  /** ACP 自己报的类别（exec.start 的 hint）：omp 的读取 / 搜索在 kind 里都是 generic */
  hint?: ExecHint
  writePaths?: readonly string[]
}
export type ExecHint = 'read' | 'search' | 'fetch' | 'think'

type Raw = Record<string, unknown>
const TARGET_MAX = 120
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const line = (s: string): string => {
  const one = s.replace(/\s+/g, ' ').trim()
  const chars = Array.from(one)
  return chars.length > TARGET_MAX ? chars.slice(0, TARGET_MAX - 1).join('') + '…' : one
}
const base = (p: unknown): string => str(p).replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''
const host = (u: unknown): string => {
  try { return new URL(str(u)).host || str(u) } catch { return str(u) }
}
export function parseDetail(detail: string): Raw | null {
  if (detail[0] !== '{') return null
  try {
    const v: unknown = JSON.parse(detail)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : null
  } catch { return null } // 主进程那份只留尾巴，超长的参数解不开：退回标签
}

/** 读 `<名字>/SKILL.md` = 用这个技能（Codex / omp 没有单独的技能工具） */
const skillOf = (p: unknown): string => /([^\\/]+)[\\/]SKILL\.md$/.exec(str(p))?.[1] ?? ''

/** 剥掉 `/bin/zsh -lc "…"` 这层壳（Codex 每条命令都套着） */
export function unwrapShell(command: string): string {
  const m = /^\s*(?:\/usr\/bin\/env\s+)?(?:\/(?:usr\/)?bin\/)?(?:ba|z|da)?sh\s+-(?:l?c|c|lc|ic|ilc)\s+([\s\S]+)$/.exec(command)
  if (!m) return command.trim()
  const body = m[1].trim()
  const q = body[0]
  if ((q === '"' || q === "'") && body.endsWith(q) && body.length > 1) {
    const inner = body.slice(1, -1)
    return (q === '"' ? inner.replace(/\\(["\\$`])/g, '$1') : inner.replace(/'\\''/g, "'")).trim()
  }
  return body
}

/** 按 `&&` `||` `;` `|` 和换行切开，引号里的不切；到 here-doc 为止（后面是内容，不是命令） */
export function splitCommands(command: string, max = 4000): string[] {
  const out: string[] = []
  let cur = '', q = ''
  const src = command.slice(0, max)
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (q) {
      if (c === '\\' && q === '"') { cur += c + (src[++i] ?? ''); continue }
      if (c === q) q = ''
      cur += c
      continue
    }
    if (c === '\\') { cur += c + (src[++i] ?? ''); continue }
    if (c === '"' || c === "'") { q = c; cur += c; continue }
    if (c === '<' && src[i + 1] === '<' && src[i + 2] !== '<') { out.push(cur); return out.map((s) => s.trim()).filter(Boolean) }
    if (c === '\n' || c === ';' || c === '|' || (c === '&' && src[i + 1] === '&')) {
      out.push(cur)
      cur = ''
      if (src[i + 1] === c && c !== '\n' && c !== ';') i++
      continue
    }
    cur += c
  }
  out.push(cur)
  return out.map((s) => s.trim()).filter(Boolean)
}

const words = (s: string): string[] => (s.match(/"(?:[^"\\]|\\.)*"|'[^']*'|[^\s"']+/g) ?? []).map((w) => (/^(["'])[\s\S]*\1$/.test(w) ? w.slice(1, -1) : w))
/** 前面的环境变量、sudo / time / caffeinate 之类不是正主 */
function bare(w: string[]): string[] {
  let i = 0
  while (i < w.length) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w[i])) i++
    else if (['sudo', 'time', 'nohup', 'exec', 'command', 'env'].includes(w[i])) i++
    else if (w[i] === 'caffeinate' || w[i] === 'nice') { i++; while (w[i]?.startsWith('-')) i++ }
    else if (w[i] === 'timeout' || w[i] === 'gtimeout') { i += 2 }
    else break
  }
  return w.slice(i)
}
const SKIP = new Set(['cd', 'echo', 'printf', 'export', 'set', 'source', '.', 'true', 'false', ':', 'pwd', 'pushd', 'popd', 'unset', 'setopt', 'umask', 'if', 'then', 'else', 'fi', 'for', 'do', 'done', 'while', '{', '}', '(', ')'])
const READERS = new Set(['cat', 'head', 'tail', 'less', 'more', 'bat', 'nl', 'jq', 'wc', 'stat', 'file', 'ls', 'tree', 'du'])
const FINDERS = new Set(['rg', 'grep', 'egrep', 'fgrep', 'ag', 'ack', 'find', 'fd', 'mdfind'])
const RUNNERS = new Set(['npm', 'pnpm', 'yarn', 'bun'])
const operands = (w: string[]): string[] => w.filter((x) => !x.startsWith('-') && !/^\d*[<>]/.test(x))

function oneCommand(segment: string): ExecAction | null {
  const w = bare(words(segment))
  const cmd = base(w[0])
  // `cat > 文件`、`echo … >> 文件`、`tee 文件`：是写入，不是读取
  const into = ['cat', 'echo', 'printf'].includes(cmd) ? /(?:^|\s)>{1,2}\s*("[^"]+"|'[^']+'|[^\s&|;<>]+)/.exec(segment)?.[1] : cmd === 'tee' ? operands(w.slice(1))[0] : undefined
  if (into && !into.startsWith('/dev/')) return { act: 'write', target: base(into.replace(/^["']|["']$/g, '')) }
  if (!cmd || SKIP.has(cmd)) return null
  const rest = w.slice(1), args = operands(rest)
  if (cmd === 'git') {
    let i = 0
    while (rest[i] === '-C' || rest[i] === '-c') i += 2
    const sub = rest[i] ?? ''
    if (sub === 'commit') {
      const at = rest.findIndex((x) => x === '-m' || x === '-am' || x === '--message')
      const said = (rest[at + 1] ?? '').split('\n')
      return { act: 'commit', target: at >= 0 ? line(/^\$\(cat\s*<</.test(said[0]) ? said[1] ?? '' : said[0]) : '' }
    }
    if (sub === 'push') return { act: 'push', target: line(operands(rest.slice(i + 1)).join(' ')) }
    if (sub === 'grep') return { act: 'search', target: line(operands(rest.slice(i + 1))[0] ?? '') }
    return { act: 'git', target: line(['git', sub].filter(Boolean).join(' ')) }
  }
  if (RUNNERS.has(cmd)) {
    const sub = args[0] ?? ''
    const script = sub === 'run' || sub === 'run-script' ? args[1] ?? '' : sub
    if (['install', 'i', 'ci', 'add'].includes(sub)) return { act: 'install', target: line(args.slice(1).join(' ')) }
    if (/^test(:|$)|^t$|e2e/.test(script)) return { act: 'test', target: line(args.slice(args.indexOf(script) + 1).map(base).join(' ')) }
    if (/^(check|lint|typecheck|format)(:|$)/.test(script)) return { act: 'check', target: line(script) }
    if (/build|dist|package|bundle/.test(script)) return { act: 'build', target: line(script) }
    return { act: 'run', target: line(segment) }
  }
  if (cmd === 'npx' || cmd === 'bunx') return oneCommand(args.join(' ')) ?? { act: 'run', target: line(segment) }
  if (['pytest', 'vitest', 'jest', 'mocha', 'playwright'].includes(cmd) || (cmd === 'node' && rest.includes('--test')) || (['go', 'cargo', 'swift', 'flutter', 'dotnet'].includes(cmd) && args[0] === 'test'))
    return { act: 'test', target: line(args.filter((x) => x !== 'test').map(base).join(' ')) }
  if (['tsc', 'eslint', 'prettier', 'ruff', 'mypy', 'stylelint', 'shellcheck'].includes(cmd)) return { act: 'check', target: cmd }
  if (['make', 'xcodebuild', 'electron-vite', 'vite', 'webpack', 'esbuild', 'electron-builder'].includes(cmd) || (['go', 'cargo', 'swift', 'flutter', 'dotnet'].includes(cmd) && args[0] === 'build')) return { act: 'build', target: line([cmd, args[0]].filter(Boolean).join(' ')) }
  if ((cmd === 'pip' || cmd === 'pip3' || cmd === 'brew') && args[0] === 'install') return { act: 'install', target: line(args.slice(1).join(' ')) }
  const skill = READERS.has(cmd) || cmd === 'sed' ? skillOf(args[args.length - 1]) : ''
  if (skill && !(cmd === 'sed' && rest.some((x) => /^-[a-zA-Z]*i/.test(x)))) return { act: 'skill', target: skill }
  if (cmd === 'sed' && !rest.some((x) => /^-[a-zA-Z]*i/.test(x))) return { act: 'read', target: base(args[args.length > 1 ? args.length - 1 : 0]) }
  if (READERS.has(cmd)) return { act: 'read', target: base(args[args.length - 1]) || cmd }
  if (FINDERS.has(cmd)) {
    const name = cmd === 'find' ? rest[rest.findIndex((x) => x === '-name' || x === '-iname' || x === '-path') + 1] : undefined
    return { act: 'search', target: line((cmd === 'find' ? (rest.some((x) => /^-i?name$|^-path$/.test(x)) ? name : args[0]) : args[0]) ?? '') }
  }
  if (cmd === 'curl' || cmd === 'wget') return { act: 'web', target: host(args.find((x) => /^https?:/.test(x)) ?? args[0]) }
  if (cmd === 'sleep') return { act: 'wait', target: '' }
  if (cmd === 'rm' || cmd === 'rmdir' || cmd === 'trash') return { act: 'delete', target: base(args[0]), ...(args.length > 1 ? { more: args.length - 1 } : {}) }
  return { act: 'run', target: line(segment) }
}

/** 一串命令里挑一件最要紧的说：提交 / 推送 > 测试 > 构建 > 检查 > 安装 > 删除 > 别的运行 > git 查看 > 联网 > 搜索 > 读取 > 等待 */
const WEIGHT: Partial<Record<ExecAct, number>> = { push: 12, commit: 11, test: 10, build: 9, check: 8, install: 7, delete: 6, write: 6, run: 5, git: 4, web: 3, search: 2, skill: 2, read: 1, wait: 0 }
export function commandAction(command: string): ExecAction {
  const body = unwrapShell(command)
  let best: ExecAction | null = null
  for (const seg of splitCommands(body)) {
    const a = oneCommand(seg)
    if (a && (!best || (WEIGHT[a.act] ?? 0) > (WEIGHT[best.act] ?? 0))) best = a
  }
  return best ?? { act: 'run', target: line(body) }
}

// ── 这条命令会往哪些文件里写（2026-12-23，「本次产出 / 本次修改」的归属用，main/agentChat/turnModified.ts）──
/** 只看不写的命令；`echo` 之类在 SKIP 里，同样不写 */
const LOOKERS = new Set([...READERS, ...FINDERS, 'diff', 'cmp', 'sort', 'uniq', 'cut', 'tr', 'awk', 'which', 'open', 'test', '[', '[[', 'md5', 'shasum', 'sleep', 'wait', 'kill', 'ps', 'date', 'basename', 'dirname', 'realpath', 'readlink', 'cat'])
const GIT_WRITES = new Set(['checkout', 'restore', 'switch', 'merge', 'rebase', 'pull', 'stash', 'apply', 'am', 'cherry-pick', 'revert', 'reset', 'clone', 'worktree', 'clean', 'archive', 'mv'])
const COPIERS = new Set(['cp', 'mv', 'ln', 'rsync', 'install', 'ditto'])
/** 重定向的去处（引号里的 `>` 不算） */
const redirects = (segment: string): string[] =>
  [...segment.replace(/(>\s*)?("(?:[^"\\]|\\.)*"|'[^']*')/g, (m, into: string | undefined) => (into ? m : ' ')).matchAll(/>{1,2}\s*("[^"]+"|'[^']+'|[^\s&|;<>()]+)/g)].map((m) => m[1]).filter((p) => !/^["']?\/dev\//.test(p))

/** 终端调用的命令原文；各家放的字段不同（Claude / Codex 的 JSON，omp 直接就是命令）。命令自带工作目录的，补成一句 cd */
export function commandOf(detail: string): string {
  if (detail[0] !== '{') return detail
  const d = parseDetail(detail)
  if (!d) return detail
  const c = d.command ?? d.cmd, dir = d.cwd ?? d.workdir
  const cmd = Array.isArray(c) ? String(c[c.length - 1] ?? '') : typeof c === 'string' ? c : ''
  return cmd && typeof dir === 'string' && dir ? `cd ${JSON.stringify(dir)}\n${cmd}` : cmd
}

/** `text` = 命令里可能写到文件的那部分原文（读取、搜索、提交里出现的文件名都去掉；复制只留目标）；`writes` = 有没有会写文件的命令。
 *  认不出的命令（脚本、构建）整段留下：宁可当它会写。 */
export function commandWrites(command: string): { text: string; writes: boolean } {
  const keep: string[] = [], loops: string[] = []
  let writes = false
  // here-doc：`cat > 文件 <<E` 的正文是文件内容，不是命令；喂给 python / node 的是脚本，留下
  const flat = unwrapShell(command).replace(/([^\n]*)<<-?[ \t]*(['"\\]?)(\w+)['"]?([^\n]*)\n([\s\S]*?)(?:\n[ \t]*\3[ \t]*(?=[\n)]|$)|$)/g, (_m, head: string, _q, _w, tail: string, body: string) => {
    if (!/(?:^|[;&|(]\s*)(?:sudo\s+)?(?:cat|tee)\b[^;&|]*$/.test(head)) { keep.push(body); writes = true }
    return head + ' ' + tail
  })
  for (const raw of splitCommands(flat, 200_000)) {
    const seg = raw.replace(/^(?:(?:do|then|else|if|while|until)\s+|[!{(]\s*)+/, '')
    const w = bare(words(seg)), cmd = base(w[0]), rest = w.slice(1), args = operands(rest)
    const into = redirects(seg)
    if (into.length) { keep.push(...into); writes = true }
    if (cmd === 'cd' || cmd === 'pushd') { keep.push(seg); continue }
    if (!cmd || cmd === 'for') { loops.push(seg); continue }
    if (cmd === 'git') {
      let i = 0
      while (rest[i] === '-C' || rest[i] === '-c') i += 2
      if (GIT_WRITES.has(rest[i] ?? '')) { keep.push(seg); writes = true }
      continue
    }
    const readsOnly = cmd === 'find' ? !rest.some((x) => /^-(?:exec|execdir|delete|ok|fprint)/.test(x)) : cmd === 'sed' ? !rest.some((x) => /^-[a-zA-Z]*i/.test(x)) : SKIP.has(cmd) || LOOKERS.has(cmd)
    if (readsOnly) continue
    writes = true
    if (COPIERS.has(cmd) && args.length > 1) {
      const to = args[args.length - 1]
      keep.push(JSON.stringify(to), ...args.slice(0, -1).map((a) => JSON.stringify(to.replace(/\/$/, '') + '/' + base(a))))
    } else if (cmd !== 'rm' && cmd !== 'rmdir' && cmd !== 'trash') keep.push(seg)
  }
  return { text: [...keep, ...(writes ? loops : [])].join('\n'), writes }
}

const files = (paths: readonly unknown[], act: ExecAct): ExecAction => {
  if (act === 'read' && paths.length === 1 && skillOf(paths[0])) return { act: 'skill', target: skillOf(paths[0]) }
  const names = [...new Set(paths.map(base).filter(Boolean))]
  return { act, target: names[0] ?? '', ...(names.length > 1 ? { more: names.length - 1 } : {}) }
}
/** 命令：认得出在读什么、测什么就写那个对象；只知道是「运行」时，有说明（Claude 的 description、omp 的意图）用说明，比一长串命令好懂。
 *  两样都写会变成「跑测试 Run tests」 */
function command(cmd: string, say = ''): ExecAction {
  const a = commandAction(cmd)
  if (say && a.act === 'commit' && !a.target) return { act: 'commit', target: line(say) }
  return say && a.act === 'run' ? { act: 'run', target: line(say) } : a
}

/** Claude 自带工具 / 宿主工具：按名字认。标签就是工具名（claudeEvents.ts 的 toLabel） */
const NAMED: Record<string, (d: Raw) => ExecAction> = {
  Edit: (d) => files([d.file_path], 'edit'),
  MultiEdit: (d) => files([d.file_path], 'edit'),
  NotebookEdit: (d) => files([d.notebook_path ?? d.file_path], 'edit'),
  Glob: (d) => ({ act: 'search', target: line(str(d.pattern)) }),
  Grep: (d) => ({ act: 'search', target: line(str(d.pattern)) }),
  ToolSearch: (d) => ({ act: 'search', target: line(str(d.query)) }),
  WebSearch: (d) => ({ act: 'web', target: line(str(d.query)) }),
  WebFetch: (d) => ({ act: 'web', target: host(d.url) }),
  Agent: (d) => ({ act: 'agent', target: line(str(d.description)) }),
  Task: (d) => ({ act: 'agent', target: line(str(d.description)) }),
  Skill: (d) => ({ act: 'skill', target: line(str(d.skill)) }),
  SendMessage: (d) => ({ act: 'message', target: line(str(d.summary) || str(d.to)) }),
  SubagentHandback: () => ({ act: 'message', target: '' }),
  Monitor: (d) => ({ act: 'wait', target: line(str(d.description)) }),
  ScheduleWakeup: (d) => ({ act: 'wait', target: line(str(d.reason)) }),
  TaskOutput: () => ({ act: 'wait', target: '' }),
  AskUserQuestion: () => ({ act: 'ask', target: '' }),
  TodoWrite: () => ({ act: 'plan', target: '' }),
  EnterPlanMode: () => ({ act: 'plan', target: '' }),
  TaskStop: () => ({ act: 'agent', target: '' }),
  ListAgents: () => ({ act: 'agent', target: '' }),
  ExitPlanMode: () => ({ act: 'plan', target: '' })
}

/** Codex 的条目：detail 就是整个条目，带 type */
function codexItem(d: Raw): ExecAction | null {
  switch (d.type) {
    case 'command_execution': return command(str(d.command))
    case 'file_change': {
      const ch = (Array.isArray(d.changes) ? d.changes : []).filter((x): x is Raw => !!x && typeof x === 'object')
      const kinds = new Set(ch.map((x) => (typeof x.kind === 'string' ? x.kind : (x.kind as Raw | undefined)?.type)))
      return files(ch.map((x) => x.path), kinds.size === 1 && kinds.has('add') ? 'create' : kinds.size === 1 && kinds.has('delete') ? 'delete' : 'edit')
    }
    case 'web_search': return str(d.query) ? { act: 'web', target: line(str(d.query)) } : null // 开始时搜索词是空的，完成时补在标签里
    case 'image_view': return files([d.path], 'image')
    case 'sub_agent_activity': return { act: 'agent', target: line(base(d.agentPath)) }
    case 'collab_agent_tool_call': return { act: 'agent', target: line(str(d.prompt)) }
    case 'context_compaction': return { act: 'compact', target: '' }
    case 'sleep': return { act: 'wait', target: '' }
    default: return null
  }
}

const PLAN_TOOL = /^(plan_(create|get|list|archive)|step_update)$/
const HINT: Record<ExecHint, ExecAct> = { read: 'read', search: 'search', fetch: 'web', think: 'tool' }
const LABEL: readonly [string, ExecAct][] = [
  ['运行 ', 'run'], ['编辑 ', 'edit'], ['读取 ', 'read'], ['修改 ', 'edit'], ['创建 ', 'create'], ['删除 ', 'delete'], ['查看图片 ', 'image'], ['联网搜索', 'web'] // i18n-allow: 与主进程标签模板逐字匹配
]

/** 同一条调用在流式时每秒要认好几遍（摘要、明细、时间线各一遍），参数没变就用上回的。归约器是原地改这个对象的，
 *  所以按字段比、不按对象引用当「没变」 */
const memo = new WeakMap<object, { label: string; detail: string; kind?: ExecKind; hint?: ExecHint; tool?: ChatToolInfo; paths?: readonly string[]; out: ExecAction }>()
export function execAction(e: ExecActionInput): ExecAction {
  const m = memo.get(e)
  if (m && m.label === e.label && m.detail === e.detail && m.kind === e.kind && m.hint === e.hint && m.tool === e.tool && m.paths === e.writePaths) return m.out
  const out = classify(e)
  memo.set(e, { label: e.label, detail: e.detail, kind: e.kind, hint: e.hint, tool: e.tool, paths: e.writePaths, out })
  return out
}
/** 这条调用的工具：agent 单独报的；没报、但把 MCP 全名整个写在标题里的也认。标签是一句话的不猜 */
export const execTool = (e: Pick<ExecActionInput, 'label' | 'tool'>): ChatToolInfo | undefined =>
  e.tool ?? (/^mcp__[\w-]+?__[\w-]+$/.test(e.label ?? '') ? { name: e.label } : undefined)
function classify(raw: ExecActionInput): ExecAction {
  const e = { ...raw, label: raw.label ?? '', detail: raw.detail ?? '' } // 旧存档可能缺字段
  if (e.tool?.name) {
    const name = e.tool.name.replace(/^mcp__.+?__/, '')
    if (/^card_/.test(name)) return { act: 'ask', target: '' }
    if (PLAN_TOOL.test(name)) return { act: 'plan', target: '' }
    // 宿主自己的协作工具：派活、上下级来回的话。别的 MCP 服务器起一样的名字不算
    if (e.tool.server === 'eas-term' || e.tool.name.startsWith('mcp__eas-term__')) {
      const a = parseDetail(e.detail) ?? {}
      if (name === 'team_spawn') return { act: 'assign', target: line(str(a.goal)) }
      if (name === 'team_send' || name === 'team_report') return { act: 'message', target: line(str(a.summary) || str(a.note) || str(a.message) || str(a.reason)) }
    }
    return { act: 'mcp', target: name }
  }
  const d = parseDetail(e.detail)
  const label = e.label.trim()
  const named = !e.tool && execTool(e)
  if (named) return classify({ ...e, tool: named })
  if (d && typeof d.type === 'string') {
    const c = codexItem(d)
    if (c) return c
  }
  if (Object.hasOwn(NAMED, label)) {
    const a = NAMED[label](d ?? {})
    return a.target || !e.writePaths?.length ? a : files(e.writePaths, a.act)
  }
  if (d && typeof d.file_path === 'string') {
    if (e.kind === 'read') return files([d.file_path], 'read')
    if (e.kind === 'edit') return files([d.file_path], typeof d.content === 'string' ? 'write' : 'edit')
  }
  if (d && typeof d.command === 'string') return command(d.command, str(d.description))
  const known = LABEL.find(([p]) => label.startsWith(p))
  // omp / 通用 ACP：标签是模型写的意图。命令原文就是 detail
  if (e.kind === 'terminal') return known ? command(e.detail && e.detail[0] !== '{' ? e.detail : label.slice(known[0].length)) : command(e.detail, label === e.detail ? '' : label)
  if (known) return { act: known[1], target: line(label.slice(known[0].length)) }
  if (e.kind === 'edit') {
    const p = d?.path ?? e.writePaths?.[0]
    if (str(p)) return files([p], d && typeof d.content === 'string' ? 'write' : 'edit')
    return { act: 'edit', target: line(label) }
  }
  if (d && e.hint !== 'fetch' && e.kind !== 'integration') {
    if (typeof d.pattern === 'string') return { act: 'search', target: line(d.pattern) }
    const keys = Object.keys(d)
    // 执行清单（harness 不报工具名，认参数）
    if (keys.includes('planId') || (Array.isArray(d.steps) && keys.includes('title'))) return { act: 'plan', target: '' }
    if (typeof d.path === 'string' && (e.hint === 'read' || keys.every((k) => ['path', 'offset', 'limit', 'selector'].includes(k)))) return files([d.path], 'read')
  }
  if (e.hint && e.hint !== 'think') return { act: HINT[e.hint], target: line(label) }
  if (e.kind === 'read') return { act: 'read', target: line(label) }
  if (e.kind === 'search') return { act: 'search', target: line(label) }
  return { act: 'tool', target: line(label) }
}
