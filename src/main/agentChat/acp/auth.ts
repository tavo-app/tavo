// 登录方式分类与 setup 类报错的判定（ACP 通用化 P2a 任务 11，M5）。
//
// 对方在 initialize 回包里报 `authMethods`（schema 1.35.0 的 AuthMethod：不带 `type` 的是 agent 型，靠 `authenticate` 让对方自己登录；
// `type: 'terminal'` 是「在终端里用同一个程序加这些参数跑一遍」；`type: 'env_var'` 是「设这些环境变量」）。这里按数据声明的 `login`
// 把它们分成三种能给用户看的（`AcpAuthMethodView`）与对应的做法（`AcpAuthPlan.run`）：
//   · 声明覆盖优先（键 = methodId）：'terminal' → 单独跑 `fallback.terminalArgs`、跑完重连；'terminal-then-agent' → 同样的参数、跑完再
//     authenticate；'instructions' → 只给说明与 `docsUrl`；'agent' → authenticate
//   · 没声明的按 schema 的 `type`：terminal → `execArgs + method.args`，`method.env` 进登录环境（去掉 EAS_* 与注入类变量）、跑完重连；
//     env_var → 只给说明（**TAVO 不收 key**，没有 env 型）；没有 type → authenticate。只认 schema 的 `type`：qwen 那种 `_meta.type`
//     旧写法不认，靠声明定
//   · **`_meta.terminal-auth.command` 一个字都不读**：那是对方给的绝对路径命令，执行它等于让 agent 指定我们在用户机器上跑什么
//   · 一个能操作的都没有（含 authMethods 为空，auggie 就这样仍回要登录）且声明了 `fallback` → 合成一条「在终端里登录」
// 终端型只给参数与环境（相对 `exec.bin`）；真正拼命令、起 PTY 在启动声明的 `login.command` 与 `loginPty.ts`（任务 11b / 12）。
//
// 纯函数，electron-free（`acp/electronFree.test.ts` 钉着）；通用层不出现 omp 的名字。对方给的文字（name / description）不可信：
// 去看不见的字符（控制、双向、零宽）、截断；id 原样留着（authenticate 要原样回给对方）。
import { tm } from '../../../shared/i18n/current.ts'
import { isEasEnvName, isInjectionEnvName, type AcpLoginDecl } from '../../../shared/acpAgentDecl.ts'
import type { AcpAuthMethodView } from '../../../shared/agentChat.ts'
import { isObj } from './capabilities.ts'
import { clip, stripInvisible } from './sanitize.ts'

export type { AcpAuthMethodView }

/** 一种登录方式怎么做。`terminal` 的 `args` 拼在 `exec.bin` 后面跑，`env` 只是对方方法里给的那几个（登录环境的其余部分由启动声明定）；
 *  `then`：跑完（退出码 0）之后重连（'reconnect'）还是再 authenticate（'authenticate'）。`none` = 只能看说明 */
export type AcpAuthRun =
  | { kind: 'authenticate' }
  | { kind: 'terminal'; args: string[]; env: Record<string, string>; then: 'reconnect' | 'authenticate' }
  | { kind: 'none' }

/** 这种方式能不能让对方自己登录（发 `authenticate`）：agent 型，或「终端跑完再 authenticate」。transport 与会话层的
 *  `agentChat:acpAuthenticate` 共用这一份判据（任务 11b 复核），别各写一遍 */
export function isAuthenticateRun(run: AcpAuthRun): boolean {
  return run.kind === 'authenticate' || (run.kind === 'terminal' && run.then === 'authenticate')
}

export interface AcpAuthPlan {
  view: AcpAuthMethodView
  run: AcpAuthRun
}

/** 合成的那条「在终端里登录」的 id（对方的 methodId 不会长这样：带冒号前缀） */
export const DECL_LOGIN_ID = 'decl:login'
/** 一次最多认几种方法（对方给的数据不可信） */
const MAX_METHODS = 32
const ID_MAX = 256
const NAME_MAX = 120
const DESC_MAX = 500
const ARGS_MAX = 64
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

const cleanText = (v: unknown, max: number): string => (typeof v === 'string' ? clip(stripInvisible(v).trim(), max) : '')

/** 对方方法里的 env（schema：`Record<string, string>`）：只收合法变量名与字符串值，去掉 EAS_* 与能注入代码的变量 */
function cleanEnv(v: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!isObj(v)) return out
  for (const [k, val] of Object.entries(v)) {
    if (typeof val !== 'string' || !ENV_NAME_RE.test(k) || isEasEnvName(k) || isInjectionEnvName(k)) continue
    out[k] = val
  }
  return out
}

/** 对方方法里的 args：只收字符串 */
const cleanArgs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((a): a is string => typeof a === 'string').slice(0, ARGS_MAX) : [])

/**
 * 把 initialize 回包的 `authMethods` 分成登录方式。`how.execArgs` 是数据声明的 `exec.args`（schema 终端型的参数拼在它后面）；
 * 不给 = 没法拼，schema 终端型只给说明（N-e：通用声明缺省 execArgs 时没有这类终端型方法）。`how.docsUrl` 给说明型方法带上
 */
export function planAuthMethods(raw: unknown, how: { login?: AcpLoginDecl; execArgs?: readonly string[]; docsUrl: string }): AcpAuthPlan[] {
  const fallback = how.login?.fallback
  const fallbackArgs = fallback ? [...fallback.terminalArgs] : undefined
  const plans: AcpAuthPlan[] = []
  const list = Array.isArray(raw) ? raw.slice(0, MAX_METHODS) : []
  for (const m of list) {
    // id 原样给界面、原样回给对方，所以不截断：超过 ID_MAX 的整条跳过（任务 11a 复核 Minor 4）
    if (!isObj(m) || typeof m.id !== 'string' || m.id === '' || m.id.length > ID_MAX) continue
    const id = m.id
    const name = cleanText(m.name, NAME_MAX) || cleanText(id, NAME_MAX)
    const description = cleanText(m.description, DESC_MAX)
    const view = (kind: AcpAuthMethodView['kind']): AcpAuthMethodView => ({
      id,
      name,
      kind,
      ...(description ? { description } : {}),
      ...(kind === 'instructions' && how.docsUrl ? { docsUrl: how.docsUrl } : {})
    })
    const instructions = (): AcpAuthPlan => ({ view: view('instructions'), run: { kind: 'none' } })
    const declared = how.login?.methods?.[id]
    if (declared === 'instructions') plans.push(instructions())
    else if (declared === 'agent') plans.push({ view: view('agent'), run: { kind: 'authenticate' } })
    else if (declared === 'terminal') {
      // 声明了终端登录却没给单独跑的参数：没法跑，只给说明
      plans.push(fallbackArgs ? { view: view('terminal'), run: { kind: 'terminal', args: [...fallbackArgs], env: {}, then: 'reconnect' } } : instructions())
    } else if (declared === 'terminal-then-agent') {
      // 没给参数时退成只 authenticate（对方多半会自己提示先去终端登录）
      plans.push(fallbackArgs ? { view: view('terminal'), run: { kind: 'terminal', args: [...fallbackArgs], env: {}, then: 'authenticate' } } : { view: view('agent'), run: { kind: 'authenticate' } })
    } else if (m.type === 'terminal') {
      plans.push(how.execArgs ? { view: view('terminal'), run: { kind: 'terminal', args: [...how.execArgs, ...cleanArgs(m.args)], env: cleanEnv(m.env), then: 'reconnect' } } : instructions())
    } else if (m.type === undefined || m.type === 'agent') plans.push({ view: view('agent'), run: { kind: 'authenticate' } })
    // env_var 与认不出的 type：TAVO 不收 key，也不猜怎么做，只给说明
    else plans.push(instructions())
  }
  if (fallbackArgs && !plans.some((p) => p.run.kind !== 'none')) {
    plans.push({ view: { id: DECL_LOGIN_ID, name: tm('chat.acp.loginInTerminal'), kind: 'terminal' }, run: { kind: 'terminal', args: fallbackArgs, env: {}, then: 'reconnect' } })
  }
  return plans
}

/** JSON-RPC error 的 data 里能拿来比对的文字：data 本身是字符串、`data.message`、`data.details`（S3 的几种形状） */
function dataTexts(data: unknown): string[] {
  if (typeof data === 'string') return [data]
  if (!isObj(data)) return []
  return [data.message, data.details].filter((v): v is string => typeof v === 'string')
}

/** 这个 JSON-RPC 错误是不是「还没配置好」：按数据声明的 `setupErrors`，任一条 `code` 对得上（给了的话）且 `dataMatch` 出现在
 *  data / data.message / data.details 里（给了的话）。没声明不认 */
export function isSetupError(err: { code?: number; message?: string; data?: unknown }, setupErrors?: AcpLoginDecl['setupErrors']): boolean {
  if (!setupErrors?.length || !err) return false
  const texts = dataTexts(err.data)
  return setupErrors.some((s) => {
    if (s.code === undefined && s.dataMatch === undefined) return false
    if (s.code !== undefined && err.code !== s.code) return false
    const match = s.dataMatch
    return match === undefined || texts.some((t) => t.includes(match))
  })
}
