// 助手简报的多 AI 支持（零 electron：启动命令、任务准入、临时目录全部注入 / 取自 node，单测用假进程）：Claude / Codex / TAVO harness(omp)
// 各自的「无工具一次性调用」参数、输出解析、错误分类，以及统一的运行器。
//
// 为什么每家都是一次性调用而不是后台会话：结果原文是不可信内容，一次性调用能在**构造上**不给模型任何工具；
// 而且便宜得多（实测：Claude ≈ 930 token；Codex ≈ 8.5 千 token（内置工具定义关不掉；去掉技能清单前是 1.4–1.9 万）；omp ≈ 几百 token）。
//   · Claude：沿用知识库补全那套（wiki/indexJob.ts 的 claudeFillArgs + parseClaudeJson），模型 haiku。
//   · Codex：`codex exec --json --ephemeral -s read-only --ignore-user-config --ignore-rules`，`-c instructions=` 换掉 ~2.1 万 token 的基础提示，
//     `--disable` 关掉 shell / 插件 / 应用 / 浏览器等工具类功能（只关本版本认得的，见 parseFeatureNames），推理强度 low，`skills.include_instructions=false` 去掉技能清单；
//     **关不掉的**（用假的 Responses 端点抓请求体量过，0.166）：内置工具定义（exec / wait / request_user_input + 多智能体 6 个，约 1.8 万字符）与多智能体提示（约 2.7K 字符）——
//     由模型元数据决定，`--disable`、`features.multi_agent*=false`、`agents.*` 都不动它，所以 Codex 的基线仍比 Claude / omp 高得多（见 03b）；
//     **硬护栏**：流里只要出现一条工具调用（命令 / 改文件 / MCP / 联网），立刻杀进程、判 badReply——不靠开关一个不漏。
//     不写 --model：用 Codex 自己的默认模型（模型名随账号而异，别硬编码）。--ignore-user-config 意味着只靠 config.toml 里自定义服务商登录的人用不了（会报没登录）。
//   · omp：`omp -p --no-tools --no-session --no-extensions --no-skills --no-rules --no-lsp --no-title --no-pty`，提示词走 stdin，文本模式
//     （stdout = 最终文字，stderr = 进度；失败退出码 1 + stderr 里是原因）。请求体里确实没有 tools（用本地假的 OpenAI 兼容端点 + 真 omp 二进制验过）。
//     凭证是 omp 自己的事（受管配置目录里的 agent.db）；模型用用户在 TAVO harness 设置里选的 selector，没选就交给 omp 的默认。
// 分类：在补全的 classifyCliError 之上补 Codex / omp 的措辞（401、Missing bearer、No models available、model is not supported）。
// 名单 `BRIEF_CLIS` 用无人值守名单 `UNATTENDED_AGENT_IDS`（P2b 任务 6）：简报与提炼没人在旁边，只交给上面三家写好了一次性调用的。

import { spawn } from 'node:child_process'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { FillError, FILL_TASK_COST, classifyCliError, type AdmitTask, type CliLaunch, type ModelResult, type RunModel } from '../wiki/indexJob.ts'
import type { FillErrorCode } from '../../shared/wikiBases.ts'
import { UNATTENDED_AGENT_IDS, type BuiltinAgentId } from '../../shared/agentIds.ts'

// 无人值守的简报只认内置三家：P2b 放宽 AgentId 时这里不跟着放宽。
export type BriefCli = BuiltinAgentId
export const BRIEF_CLIS: readonly BriefCli[] = UNATTENDED_AGENT_IDS
export const isBriefCli = (v: unknown): v is BriefCli => typeof v === 'string' && (BRIEF_CLIS as readonly string[]).includes(v)

/** 在补全的归类上补 Codex / omp 的措辞；拿不准一律 other（宁可说「别的原因」也不错指成没登录） */
export function classifyBriefError(text: string, errno?: string): FillErrorCode {
  const base = classifyCliError(text, errno)
  if (base !== 'other') return base
  const t = text.toLowerCase()
  if (/no models available|\/login or set an api key|not signed in|login required|(please|run) (log ?in|sign ?in)|codex login|401 unauthorized|missing bearer|incorrect api key|invalid_api_key|status 401|^401\b/m.test(t)) return 'notLoggedIn'
  if (/model.{0,60}(not supported|not found|not available)|unsupported model/.test(t)) return 'modelUnavailable'
  return 'other'
}

// ── Codex ──

/** 想关掉的工具类功能（只关本机 codex 认得的——未知名字 codex 会直接报错退出）。名单按 0.166 的 `codex features list` 挑的，
 *  新版本改名后漏关的不靠它兜底：流里出现工具调用就杀（codexToolGuard） */
export const CODEX_OFF_FEATURES = [
  'shell_tool', 'unified_exec', 'view_image', 'image_generation', 'multi_agent', 'apps', 'browser_use', 'computer_use',
  'plugins', 'goals', 'sleep_tool', 'tool_suggest', 'skill_search', 'hooks'
] as const

/** `codex features list` 的输出 → 功能名集合（每行第一列） */
export function parseFeatureNames(listOutput: string): Set<string> {
  const out = new Set<string>()
  for (const line of listOutput.split('\n')) {
    const name = /^\s*([a-z][a-z0-9_]*)\s/.exec(line)?.[1]
    if (name) out.add(name)
  }
  return out
}

/** 提示词走 stdin（最后一个参数 `-`），不进 argv。cwd 是空临时目录 */
export function codexBriefArgs(a: { cwd: string; system: string; features: ReadonlySet<string> }): string[] {
  const args = [
    'exec', '--json', '--ephemeral', '--skip-git-repo-check', '-s', 'read-only', '--ignore-user-config', '--ignore-rules',
    '-C', a.cwd, '-c', `instructions=${JSON.stringify(a.system)}`, '-c', 'model_reasoning_effort="low"', '-c', 'web_search="disabled"',
    // 不把技能清单塞进请求：默认会带上 ~/.agents/skills 里每个技能的名字 + 描述（实测 69 条、约 1.8 万字符 ≈ 4.5K token），
    // 又费额度，又把你装了哪些技能发给了服务商
    '-c', 'skills.include_instructions=false'
  ]
  for (const f of CODEX_OFF_FEATURES) if (a.features.has(f)) args.push('--disable', f)
  args.push('-')
  return args
}

/** Codex 事件流里算「工具调用」的 item 类型：除了回复 / 推理 / 错误之外的都算（command_execution、file_change、mcp_tool_call、web_search……） */
const CODEX_PLAIN_ITEMS = new Set(['agent_message', 'reasoning', 'error'])
function codexLines(stdout: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = []
  for (const l of stdout.split('\n')) {
    const s = l.trim()
    if (!s.startsWith('{')) continue
    try { const j = JSON.parse(s) as unknown; if (j && typeof j === 'object') out.push(j as Record<string, unknown>) } catch { /* 半行 / 非 JSON 跳过 */ }
  }
  return out
}
/** 流到目前为止出现过工具调用吗（运行器每来一块 stdout 就问一次，是就杀进程） */
export function codexToolGuard(stdoutSoFar: string): string | null {
  for (const j of codexLines(stdoutSoFar)) {
    if (j.type !== 'item.started' && j.type !== 'item.completed') continue
    const t = (j.item as { type?: unknown } | undefined)?.type
    if (typeof t === 'string' && !CODEX_PLAIN_ITEMS.has(t)) return `codex tried to use a tool (${t})`
  }
  return null
}

/** 解析 `codex exec --json` 的事件流：最后一条 agent_message 是简报；turn.failed / 没有回复按错误文字归类；用量取 turn.completed */
export function parseCodexJsonl(stdout: string): ModelResult {
  const guard = codexToolGuard(stdout)
  if (guard) throw new FillError('badReply', guard)
  let text: string | undefined
  let usage: ModelResult['usage']
  const errors: string[] = []
  let failed: string | undefined
  for (const j of codexLines(stdout)) {
    if (j.type === 'item.completed') {
      const it = j.item as { type?: string; text?: unknown } | undefined
      if (it?.type === 'agent_message' && typeof it.text === 'string' && it.text.trim()) text = it.text
    } else if (j.type === 'turn.completed') {
      const u = j.usage as { input_tokens?: unknown; output_tokens?: unknown } | undefined
      if (u && typeof u.input_tokens === 'number' && typeof u.output_tokens === 'number') usage = { inputTokens: u.input_tokens, outputTokens: u.output_tokens }
    } else if (j.type === 'turn.failed') {
      const m = (j.error as { message?: unknown } | undefined)?.message
      failed = typeof m === 'string' ? m : 'turn failed'
    } else if (j.type === 'error' && typeof j.message === 'string') errors.push(j.message)
  }
  if (failed !== undefined) throw new FillError(classifyBriefError([failed, ...errors].join('\n')), failed.slice(0, 200))
  if (text === undefined) {
    const all = errors.join('\n')
    throw new FillError(all ? classifyBriefError(all) : 'badReply', (all || 'codex: no reply').slice(0, 200))
  }
  return { text, ...(usage ? { usage } : {}) }
}

// ── omp（TAVO harness） ──

/** 提示词走 stdin；cwd 是空临时目录；模型用用户在 TAVO harness 设置里选的 selector（`<provider>/<model>`），没选就不传、交给 omp 自己的默认。
 *  `--no-tools` 之外的 --no-* 把扩展 / 技能 / 规则 / LSP / 标题 / PTY 都关掉 */
export function ompBriefArgs(a: { cwd: string; system: string; model?: string }): string[] {
  const args = ['-p', '--no-tools', '--no-session', '--no-extensions', '--no-skills', '--no-rules', '--no-lsp', '--no-title', '--no-pty', '--system-prompt', a.system, '--cwd', a.cwd]
  if (a.model) args.push('--model', a.model)
  return args
}

/** 文本模式：stdout 就是最终文字（stderr 是进度「Working...」） */
export function parseOmpText(stdout: string): ModelResult {
  const text = stdout.trim()
  if (!text) throw new FillError('badReply', 'omp: empty reply')
  return { text }
}

// ── 统一的一次性运行器 ──

export interface OneShotOpts {
  /** 在这个（空的临时）目录里起；返回命令 / 参数 / 环境。可以是异步的（Codex 要先问本机认得哪些功能） */
  launch: (cwd: string) => CliLaunch | Promise<CliLaunch>
  admit: AdmitTask
  taskName: (baseName: string) => string
  parse: (stdout: string) => ModelResult
  /** 每来一块 stdout 就问一次：返回文字 = 立刻杀进程并判 badReply（Codex 的工具调用护栏） */
  abortWhen?: (stdoutSoFar: string) => string | null
  /** Incremental decoder for a caller expecting a text-only stream. No tool acknowledgements. */
  observeChunk?: (chunk: string) => string | null
  requireZeroExit?: boolean
  /** For an explicitly owned one-shot process: cancellation must not leave a signal-
   * resistant child occupying the native scheduler indefinitely. Only target that child. */
  terminateStubbornChild?: boolean
  timeoutMs?: number
  idPrefix?: string
  interactive?: boolean
}

const MAX_STDOUT = 4 * 1024 * 1024
let seq = 0

/** 同补全的 createCliRunner（任务准入、空临时目录、stdin 提示词、超时 / 取消杀进程），区别：解析函数可换、失败保留 stdout + stderr 做归类、可中途否决 */
export function createOneShotRunner(o: OneShotOpts): RunModel {
  const timeoutMs = o.timeoutMs ?? 90_000
  return async (prompt, { signal, baseName, onStart }) => {
    if (signal.aborted) throw new Error('aborted')
    const done = await o.admit<{ out: string; err: string; code: number | null }>({
      id: `${o.idPrefix ?? 'schedule-brief'}:${++seq}`,
      name: o.taskName(baseName ?? ''),
      signal,
      interactive: o.interactive,
      cost: FILL_TASK_COST,
      start: async (taskSignal) => {
        if (taskSignal.aborted) throw new Error('aborted')
        try { onStart?.() } catch { /* 通知方的问题不影响调用 */ }
        const cwd = await fsp.mkdtemp(path.join(os.tmpdir(), 'eas-brief-'))
        let child: ReturnType<typeof spawn>
        try {
          const l = await o.launch(cwd)
          if (taskSignal.aborted) throw new Error('aborted')
          child = spawn(l.command, l.args, { cwd, env: l.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
        } catch (e) {
          await fsp.rm(cwd, { recursive: true, force: true }).catch(() => {})
          throw e
        }
        let force: ReturnType<typeof setTimeout> | undefined
        const kill = (): void => {
          try { child.kill() } catch { /* already gone */ }
          if (o.terminateStubbornChild && !force) {
            force = setTimeout(() => {
              // Never kill by a cached process name/PID. A recorded exit disarms this timer.
              if (child.exitCode === null && child.signalCode === null) {
                try { child.kill('SIGKILL') } catch { /* already gone */ }
              }
            }, 400)
            force.unref()
          }
        }
        const completed = new Promise<void>((r) => {
          child.once('close', () => { clearTimeout(force); r() })
          // A failed signal can emit error while the child is still alive. Owned transports
          // retain the scheduler slot until close (also follows a failed Node spawn).
          if (!o.terminateStubbornChild) child.once('error', () => r())
        }).then(() => fsp.rm(cwd, { recursive: true, force: true }).catch(() => {}))
        const result = new Promise<{ out: string; err: string; code: number | null }>((resolve, reject) => {
          let out = '', err = ''
          const timer = setTimeout(() => { kill(); reject(new Error('timeout')) }, timeoutMs)
          const onAbort = (): void => { kill(); reject(new Error('aborted')) }
          taskSignal.addEventListener('abort', onAbort, { once: true })
          const fin = (): void => { clearTimeout(timer); taskSignal.removeEventListener('abort', onAbort) }
          child.stdout!.setEncoding('utf8')
          child.stdout!.on('data', (d: string) => {
            if (out.length < MAX_STDOUT) out += d
            const veto = o.observeChunk && out.length >= MAX_STDOUT ? 'output limit' : (o.observeChunk?.(d) || o.abortWhen?.(out))
            if (veto) { fin(); kill(); reject(new FillError('badReply', veto)) }
          })
          child.stderr!.on('data', (d: Buffer) => { if (err.length < 16384) err += d.toString('utf8') })
          child.once('error', (e) => { fin(); reject(e) })
          child.once('close', (code) => { fin(); resolve({ out, err, code }) })
        })
        void result.catch(() => {})
        child.stdin!.on('error', () => { /* 进程先退出时写 stdin 会 EPIPE，交给 close 处理 */ })
        child.stdin!.end(prompt, 'utf8')
        return { result, completed }
      }
    }).catch((e: unknown) => {
      if (e instanceof FillError) throw e
      const err = e as { code?: unknown; message?: unknown } | null
      throw new FillError(classifyBriefError(typeof err?.message === 'string' ? err.message : String(e), typeof err?.code === 'string' ? err.code : undefined), String(err?.message ?? e).slice(0, 200))
    })
    if (done.code === 0) return o.parse(done.out)
    if (o.requireZeroExit) throw new FillError(classifyBriefError(done.err), 'unsuccessful exit')
    // 非零退出：先看 stdout 里有没有能解出来的东西 / 有类别的错（Codex 的失败在事件流里），没有再按 stderr + stdout 归类（omp 的失败在 stderr）
    try { return o.parse(done.out) } catch (e) {
      if (e instanceof FillError && e.code !== 'badReply') throw e
      const text = `${done.err}\n${done.out}`.trim()
      throw new FillError(classifyBriefError(text), (done.err.trim().split('\n').filter((l) => !/^working\.\.\.$/i.test(l.trim()))[0] ?? text).slice(0, 200) || `exit ${done.code}`)
    }
  }
}
