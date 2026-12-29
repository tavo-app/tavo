// TAVO harness（omp）的旁路：引擎扩展把 ACP 上看不到的事写到 stderr 报给宿主（2026-12-16 第 2 步；2026-12-17 随引擎 19 收窄）。
//
// ── 现在报什么（引擎 19 起）──────────────────────────────────────────────────
// 起进程时带一个我们写的引擎扩展（`--extension=<路径>`，`omp/launch.ts`）。它只报两样：
//   · **还在跑的后台任务**（`jobs`）。一轮说完以后命令还在后台跑着，ACP 上没有任何东西说这件事。扩展读引擎给扩展的任务快照
//     （`ctx.getAsyncJobSnapshot()`，不靠数事件：任务可以不经任何事件就结束 / 被取消），一变就报；transport 转成
//     `background.tasks` —— 界面的「后台任务运行中」、完成提示往后放、空闲回收不动它，走的都是 Claude 后台任务那条现成的路。
//   · 每一轮的头尾（`run` 恒为 `self: false`、`idle`）。任务清单排在它们前面报。
// 宿主（`acp/transport.ts`）读 stderr 时先过这里的读取器：信号行拿走，其余原样进报错尾巴。
//
// ── 不再报什么，为什么 ──────────────────────────────────────────────────────
// 18.17.0 里后台命令跑完，引擎会自己起一段接着干，那一段在 ACP 上一个字都不发；扩展当时把那一段的正文、思考、工具也报上来，
// 由 transport 补成一段看得见、按得了停的对话。19 在 ACP 下不再自己起一段（上游 `backgroundLifecycle: "externalHost"`，19.7.1 实测）：
//   · `cmd &` 放到后台的命令跑完不叫醒它：结果要它在这一轮里用 `wait` 等，或并进下一条消息；
//   · 前台命令超过 60 秒被挪到后台时，用户那一轮不结束，结果回来后在同一轮里接着干，内容全在 ACP 上；
//   · 那时按停：这一轮收尾、命令接着跑，跑完的结果并进下一条消息。
// 每一轮的内容 ACP 上都有，扩展再报就是两份 —— stderr 与 stdout 是两根管道，晚到的几行还会在那一轮收尾之后被当成新的一段。
// 所以扩展不再把任何一轮报成「它自己起的」，正文 / 思考 / 工具 / 心跳也不再报。读取器和 transport 里认这些信号的那半边还留着、
// 现在没有来源；引擎哪天又在 ACP 之外自己起一段，先在真引擎上量清楚（`omp/selfRunSignal.real.test.ts` 钉着现在的行为）再让扩展报。
//
// ── 行格式 ──────────────────────────────────────────────────────────────────
//   @@TAVO-SIG <id> <k> <i>/<n> <一段 JSON>
// id  扩展每次加载现编的一串，第一条 hello 带上，之后宿主只认它（模型跑的命令读不到引擎的 stderr，仿不出这个号）
// k   第几条信号（36 进制）；i/n：这条信号切成 n 行里的第 i 行
// JSON 里的非 ASCII 全转成 \uXXXX，一行不超过约 420 字节：macOS 的 PIPE_BUF 是 512，一次 write 不超过它，
// 就不会和别的进程（MCP 子进程继承了同一根管道）写进来的东西搅在一起。
//
// ── 坏了会怎样 ──────────────────────────────────────────────────────────────
// 扩展没加载 / 行丢了：宿主收不到 hello 或任务清单，界面不显示「后台任务运行中」，别的照常。
// 清空那条丢了：扩展在任务跑着时隔一阵重报、清空后再报一遍；进程没了 transport 替它清掉。扩展里每个回调都包着 try，绝不往引擎里抛。
//
// electron-free：transport 在测试里裸跑时也要用它（`acp/electronFree.test.ts`）。
import type { SelfRunSignal, SelfRunSignalReader } from '../acp/profile.ts'

export const SELF_RUN_TAG = '@@TAVO-SIG'
/** 协议版本：扩展 hello 里带的 `v` 不是它就整条旁路不认（旧文件没被覆盖掉时不拿旧格式硬读） */
export const SELF_RUN_PROTOCOL = 1
/** 扩展文件名（放在 `<userData>/omp/host-ext/`，不在引擎会自己扫的扩展目录里，免得被加载两遍） */
export const SELF_RUN_EXT_FILE = 'tavo-self-run-signal.js'
/** 一段里这么久一条信号都没有（心跳 5 秒一条）= 结尾那条丢了，宿主自己收尾 */
export const SELF_RUN_SILENCE_MS = 20_000

/** 一行最长多少（超过的半行不再攒着等，原样放过去：不是我们的信号） */
const MAX_LINE = 600
/** 一条信号最多切成几行。扩展那边的上限是按**转义前**的字数截的，中文一个字转义后占 6 个字符：
 *  最大的一条（不流式的服务商一次给整段正文，2 万字）转义后约 12 万字符、334 行。定小了整条会被丢掉（工具行永远停在「在跑」） */
const MAX_PARTS = 400

/** 引擎扩展的源码。**这段不是宿主进程里跑的**：原样写成文件，由引擎（Bun）加载。
 *  只用最朴素的语法、不用反引号与 `${`；每个回调都包着 try。改了它要跑 `omp/selfRunSignal.test.ts`
 *  （拿假的 `pi` 把它真跑一遍、输出过一遍读取器）和 `omp/selfRunSignal.real.test.ts`（真引擎）。 */
export const SELF_RUN_EXTENSION_SOURCE = String.raw`// Written by TAVO on every session start. Do not edit: it is overwritten each time.
// Reports to the host, over stderr, what ACP does not carry: the background jobs that are still running,
// plus the start and end of every run.
// Engine 19 over ACP never resumes on its own after a background job ends (the result continues inside the
// client's open prompt, or is folded into the next one), so the content of every run is already on ACP and
// none of it is relayed here: relaying it would show it twice.
// Line format and the host-side reader: src/main/agentChat/omp/selfRunSignal.ts
const TAG = '@@TAVO-SIG'
const PART = 360
const JOBS_MS = 2000

const cut = (s, n) => (s.length > n ? s.slice(0, n) + '...' : s)

export default function tavoSelfRunSignal(pi, probe) {
  try {
    const write = probe && typeof probe.__tavoWrite === 'function' ? probe.__tavoWrite : (s) => { process.stderr.write(s) }
    const id = (Math.random().toString(36).slice(2, 10) + Date.now().toString(36)).slice(0, 16)
    let seq = 0
    const put = (o) => {
      try {
        const body = JSON.stringify(o).replace(/[^\x20-\x7e]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
        const k = (++seq).toString(36)
        const n = Math.max(1, Math.ceil(body.length / PART))
        for (let i = 0; i < n; i++) write(TAG + ' ' + id + ' ' + k + ' ' + (i + 1) + '/' + n + ' ' + body.slice(i * PART, (i + 1) * PART) + '\n')
      } catch {}
    }
    const on = (name, fn) => {
      try { pi.on(name, (ev, ctx) => { try { fn(ev || {}, ctx) } catch {} }) } catch {}
    }

    // Background jobs that are still running, read from the engine's own snapshot (not counted from events:
    // a job can finish, fail or be cancelled without any event reaching an extension). Reported when the set
    // changes; while something runs the snapshot is polled, and the state is repeated now and then (and once
    // after the last job ends) so a lost line cannot leave the host showing a job forever.
    let ctxRef = null
    let jobsKey = ''
    let jobsTimer = null
    let jobsTick = 0
    let jobsBad = 0
    const sample = (ctx, again) => {
      if (ctx && typeof ctx.getAsyncJobSnapshot === 'function') ctxRef = ctx
      if (!ctxRef) return
      const list = []
      try {
        const snap = ctxRef.getAsyncJobSnapshot()
        const running = snap && Array.isArray(snap.running) ? snap.running : []
        for (const j of running.slice(0, 20)) {
          if (!j || typeof j.id !== 'string' || !j.id) continue
          const label = [j.command, j.label, j.intent].find((v) => typeof v === 'string' && v.trim())
          list.push({ id: cut(j.id, 80), label: cut(String(label || j.id).replace(/\s+/g, ' ').trim(), 200), kind: typeof j.type === 'string' && j.type ? cut(j.type, 40) : 'job' })
        }
        jobsBad = 0
      } catch {
        // The snapshot cannot be read. Once or twice: keep what was last reported. Three times in a row:
        // report "nothing running" rather than leave the host showing a job whose end it can no longer learn.
        if (++jobsBad < 3) return
        list.length = 0
      }
      const key = list.map((j) => j.id).join(' ')
      if (key !== jobsKey || again) { jobsKey = key; put({ t: 'jobs', jobs: list }) }
      if (list.length > 0 && !jobsTimer) {
        jobsTick = 0
        jobsTimer = setInterval(() => {
          try {
            jobsTick++
            const wasEmpty = jobsKey === ''
            sample(null, wasEmpty || jobsTick % 5 === 0)
            if (wasEmpty && jobsKey === '' && jobsTimer) { clearInterval(jobsTimer); jobsTimer = null }
          } catch {}
        }, JOBS_MS)
        if (jobsTimer && typeof jobsTimer.unref === 'function') jobsTimer.unref()
      }
    }

    put({ t: 'hello', v: 1 })

    // A nested run (a sub-agent) is not announced on its own: only the outermost start and end count.
    let depth = 0
    on('before_agent_start', () => { depth = 0 })
    on('agent_start', (ev, ctx) => {
      depth++
      if (depth > 1) return
      // Jobs first, then the start of the run. No run is ever reported as self-initiated (see the top of this file).
      sample(ctx)
      put({ t: 'run', self: false })
    })
    on('agent_end', (ev, ctx) => {
      if (depth > 0) depth--
      if (depth > 0) return
      // Jobs before the end of the run: the host decides "finished" or "still working in the background" at that moment.
      sample(ctx)
      put({ t: 'idle' })
    })
    // Where a command that was moved to the background shows up as a job.
    on('tool_execution_end', (ev, ctx) => { sample(ctx) })
  } catch {}
}
`

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '')
const textBlock = (text: string): Record<string, unknown> => ({ type: 'content', content: { type: 'text', text } })

/** 工具的种类。照引擎 18.17.0 `acp-event-mapper.ts` 的那张表（那里还有一条「写到设备路径算 execute」，要查它的内部登记，这里不跟） */
function kindOf(name: string): string {
  switch (name) {
    case 'read': return 'read'
    case 'write': case 'edit': return 'edit'
    case 'delete': return 'delete'
    case 'move': return 'move'
    case 'bash': case 'shell': case 'exec': case 'eval': return 'execute'
    case 'grep': case 'glob': case 'ast_grep': return 'search'
    case 'web_search': return 'fetch'
    case 'todo': return 'think'
    default: return 'other'
  }
}

const SHELL = new Set(['bash', 'shell', 'exec'])
const URL_RE = /^[a-z][a-z0-9+.-]*:\/\//i

/** 命令行工具的那一行（`$ <命令>`）：标题用它，结果里也先放它（和引擎平时发的帧一样） */
function shellLine(name: string, args: Record<string, unknown>): string | undefined {
  return SHELL.has(name) && typeof args.command === 'string' && args.command ? `$ ${args.command}` : undefined
}

/** 工具的标题。照引擎同一处：命令行工具是 `$ <命令>`；模型写了意图就用意图；否则 `<工具名>: <路径 / 命令 / 模式 / 查询>`（网址原样）；都没有就只有工具名 */
function titleOf(name: string, args: Record<string, unknown>, intent: string): string {
  const shell = shellLine(name, args)
  if (shell) return shell
  if (intent) return intent
  const target = [args.path, args.command, args.pattern, args.query].find((v): v is string => typeof v === 'string' && v !== '')
  if (target) return URL_RE.test(target) ? target : `${name}: ${target}`
  return name
}

/** 读取器：喂 stderr 的原文，拿回「不是信号的那部分」和读出来的信号。一个进程一份（id、切片、这一段的编号都是它的状态）。 */
export function createSelfRunSignalReader(): SelfRunSignalReader {
  /** 上一块末尾的半行：看着像信号行的开头，先留着等下一块 */
  let carry = ''
  /** 上一块末尾的半行不是信号、已经放过去了：下一块到第一个换行为止是它的后半截，接着放 */
  let passing = false
  /** hello 报上来的那串；没有 = 这条旁路还没通（或版本不对） */
  let id: string | null = null
  /** 正在拼的那条信号 */
  let parts: { k: string; n: number; got: string[] } | null = null
  /** 第几段（正文的 messageId 带上它，两段的第 1 条消息不会被翻译器当成同一条接着拼） */
  let run = 0
  /** 这一段里命令行工具的那一行：结束帧要再放一遍 */
  const shellLines = new Map<string, string>()

  const LINE = /^@@TAVO-SIG ([a-z0-9]{6,24}) ([a-z0-9]{1,8}) (\d{1,3})\/(\d{1,3}) (.*)$/

  function take(line: string, out: SelfRunSignal[]): void {
    const m = LINE.exec(line)
    if (!m) return
    const [, from, k, iText, nText, body] = m
    const i = Number(iText), n = Number(nText)
    if (n < 1 || n > MAX_PARTS || i < 1 || i > n) return
    if (id !== null && from !== id) return
    if (i === 1) parts = { k, n, got: [] }
    // 中间丢了一行 / 串了别的信号：整条不要
    if (!parts || parts.k !== k || parts.n !== n || parts.got.length !== i - 1) { parts = null; return }
    parts.got.push(body)
    if (i < n) return
    const json = parts.got.join('')
    parts = null
    let raw: unknown
    try {
      raw = JSON.parse(json)
    } catch {
      return
    }
    if (!isObj(raw)) return
    if (id === null) {
      // 还没认过号：只认 hello（并且协议版本对得上），认下它的号
      if (raw.t === 'hello' && raw.v === SELF_RUN_PROTOCOL) id = from
      return
    }
    const sig = toSignal(raw)
    if (sig) out.push(sig)
  }

  function toSignal(raw: Record<string, unknown>): SelfRunSignal | null {
    switch (raw.t) {
      case 'run':
        if (raw.self === true) { run++; shellLines.clear() }
        return { t: 'run', self: raw.self === true }
      case 'idle':
        return { t: 'idle' }
      case 'beat':
        return { t: 'beat' }
      case 'jobs': {
        const tasks = (Array.isArray(raw.jobs) ? raw.jobs : []).slice(0, 20).flatMap((j) => {
          const jobId = isObj(j) ? str(j.id, 80) : ''
          return isObj(j) && jobId ? [{ id: jobId, label: str(j.label, 200) || jobId, kind: str(j.kind, 40) || 'job' }] : []
        })
        return { t: 'jobs', tasks }
      }
      case 'text': {
        const text = str(raw.d, 20_100)
        if (!text) return null
        return { t: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text }, messageId: `tavo-self-${run}-${typeof raw.m === 'number' ? raw.m : 0}` } }
      }
      case 'think': {
        // 翻译器只拿思考的长度估 token，原文不需要过来（扩展那边也只报了长度）
        const n = typeof raw.n === 'number' && raw.n > 0 ? Math.min(Math.floor(raw.n), 20_000) : 0
        if (!n) return null
        return { t: 'update', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '.'.repeat(n) } } }
      }
      case 'tool': {
        const toolCallId = str(raw.id, 200), name = str(raw.name, 80)
        if (!toolCallId) return null
        const args = isObj(raw.args) ? raw.args : {}
        const shell = shellLine(name, args)
        if (shell) shellLines.set(toolCallId, shell)
        return {
          t: 'update',
          update: {
            sessionUpdate: 'tool_call', toolCallId, name, title: titleOf(name, args, str(raw.intent, 200)), kind: kindOf(name), status: 'pending', rawInput: args,
            ...(shell ? { content: [textBlock(shell)] } : {})
          }
        }
      }
      case 'done': {
        const toolCallId = str(raw.id, 200)
        if (!toolCallId) return null
        const out = str(raw.out, 4_100)
        const shell = shellLines.get(toolCallId)
        shellLines.delete(toolCallId)
        const diffs = (Array.isArray(raw.diffs) ? raw.diffs : []).filter((d): d is Record<string, unknown> => isObj(d) && typeof d.p === 'string' && typeof d.n === 'string')
        return {
          t: 'update',
          update: {
            sessionUpdate: 'tool_call_update', toolCallId, status: raw.err === true ? 'failed' : 'completed', rawOutput: { content: [{ type: 'text', text: out }] },
            content: [
              ...diffs.map((d) => ({ type: 'diff', path: d.p, oldText: typeof d.o === 'string' ? d.o : null, newText: d.n })),
              ...(shell ? [textBlock(shell)] : []),
              ...(out ? [textBlock(out)] : [])
            ]
          }
        }
      }
      default:
        return null
    }
  }

  /** 这半行还可能是一条信号行的开头 */
  const mayBeSignal = (part: string): boolean => {
    const head = `${SELF_RUN_TAG} `
    return part.length <= MAX_LINE && (part.length < head.length ? head.startsWith(part) : part.startsWith(head))
  }

  return {
    ready: () => id !== null,
    feed(chunk: string): { rest: string; signals: SelfRunSignal[] } {
      const signals: SelfRunSignal[] = []
      let rest = ''
      const data = carry + chunk
      carry = ''
      let pos = 0
      while (pos < data.length) {
        const nl = data.indexOf('\n', pos)
        if (passing) {
          if (nl < 0) { rest += data.slice(pos); break }
          rest += data.slice(pos, nl + 1)
          pos = nl + 1
          passing = false
          continue
        }
        if (nl < 0) {
          const part = data.slice(pos)
          if (mayBeSignal(part)) carry = part
          else { rest += part; passing = true }
          break
        }
        const line = data.slice(pos, nl)
        pos = nl + 1
        // 信号行不进报错尾巴，认不出的也一样吞掉（半截信号对排障的人没用，还会把真正的报错挤出那 40 块）
        if (line.startsWith(`${SELF_RUN_TAG} `)) take(line.endsWith('\r') ? line.slice(0, -1) : line, signals)
        else rest += `${line}\n`
      }
      return { rest, signals }
    }
  }
}
