// 助手简报的主进程接线：把 briefFlow（零 electron）接到真实的一次性 AI 调用、应用任务准入、语言、助理目录上。
//
// 三家 AI 各有一条「无工具的一次性调用」（参数 / 解析 / 归类在 briefCli.ts）：
//   · Claude：wiki/indexJob.ts 的 createCliRunner + claudeFillArgs + 汇报员系统提示（haiku，≈ 930 token）
//   · Codex：`codex exec --json --ephemeral …`，认得哪些工具类功能先问本机（`codex features list`，缓存）；流里出现工具调用就杀（硬护栏）
//   · TAVO harness(omp)：随包二进制 `omp -p --no-tools …`，环境 / 凭证 / 受管配置目录与会话同一套（ompBaseEnv、writeManagedConfig）
// 用哪家 = 这条汇报记着的 AI（任务自己用的那个；汇总取开了简报的任务里最常用的）。都经 runAppTask 任务准入（资源紧张排队、运行中心可见、可取消）。
// 不用后台会话：一次 Claude 会话 8.7 万 token，且会话带着工具——结果原文是不可信内容，一次性调用在构造上没有注入的落脚点。
// 费用护栏（每日 30 条）在 scheduleReports.beginBrief；开关只有用户能点（schedule:setBrief），AI 的工具改不了。

import { app } from 'electron'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import { claudeFillArgs, createCliRunner, FillError, type RunModel } from '../wiki/indexJob.ts'
import { verifyFillImmediate } from '../wiki/verifyPick.ts'
import { cliInvocation, cliInvocationEnv } from '../externalCli/cliInvocation.ts'
import { PROBE_ENV } from '../probeEnv.ts'
import { runAppTask, runManagedTask } from '../runtime/sessionStartup.ts'
import { hostPaths } from '../agentChat/omp/host.ts'
import { ompBaseEnv, ompBinPathOrNull } from '../agentChat/omp/paths.ts'
import { readOmpSetup } from '../agentChat/omp/store.ts'
import { writeManagedConfig } from '../agentChat/omp/launch.ts'
import { ompLaunchGate } from '../../shared/ompSetup.ts'
import { currentLangValue } from '../../shared/i18n/current.ts'
import { t } from '../i18n.ts'
import { BRIEF_SYSTEM_PROMPT } from './scheduleBrief.ts'
import { codexBriefArgs, codexToolGuard, createOneShotRunner, ompBriefArgs, parseCodexJsonl, parseFeatureNames, parseOmpText, type BriefCli } from './briefCli.ts'
import { produceBrief } from './briefFlow.ts'
import { assistantRoot } from './service.ts'

const abort = new AbortController()
app.on('will-quit', () => abort.abort())

/** 验收实例（EAS_VERIFY=1 且未打包、EAS_VERIFY_FILL_IMMEDIATE=1）不排资源队列，同补全；正式版恒走 runAppTask */
const admit = (): typeof runAppTask => (verifyFillImmediate(process.env, app.isPackaged)
  ? ((o) => runManagedTask({ ...o, windowId: null, projectId: null, immediate: true })) as typeof runAppTask
  : runAppTask)
const taskName = (name: string): string => t('errCore.schedule.briefTask', { name })

/** 本机 codex 认得的功能名（只关认得的，未知名字 codex 会直接报错）。只缓存成功的结果；问不到就返回空集合——没关的靠流里的工具护栏兜底 */
let codexFeatures: Promise<Set<string>> | null = null
function codexFeatureNames(): Promise<Set<string>> {
  if (codexFeatures) return codexFeatures
  const p = new Promise<Set<string>>((resolve) => {
    const l = cliInvocation('codex', 'codex', ['features', 'list'])
    execFile(l.command, l.args, { env: { ...cliInvocationEnv(PROBE_ENV, l), DISABLE_AUTOUPDATER: '1' }, timeout: 15_000, maxBuffer: 1024 * 1024, windowsHide: true }, (err, stdout) => {
      const names = err ? new Set<string>() : parseFeatureNames(String(stdout))
      if (!names.size) codexFeatures = null // 没问到：下次再问
      resolve(names)
    })
  })
  codexFeatures = p
  return p
}

/** 三家「无工具的一次性调用」运行器。**系统提示 / 任务名 / 账号环境可换**：简报用默认值并按 CLI 缓存（下面的 runnerFor）；
 *  对话摘要的提炼（agentChat/summaryDistill.ts）传自己的——同一套参数、护栏与任务准入，不另抄一份（抄出来的那份迟早和这里对不上）。
 *  accountEnv：非默认账号要带的 CLAUDE_CONFIG_DIR / CODEX_HOME（accounts/service.ts 的 accountEnvFor），放在 PROBE_ENV 之后覆盖同名变量；omp 不分账号。 */
export function oneShotRunner(cli: BriefCli, o: { system: string; taskName: (name: string) => string; idPrefix?: string; accountEnv?: Record<string, string>; timeoutMs?: number; interactive?: boolean }): RunModel {
  const acct = o.accountEnv ?? {}
  if (cli === 'codex') {
    return createOneShotRunner({
      admit: admit(), taskName: o.taskName, parse: parseCodexJsonl, abortWhen: codexToolGuard, timeoutMs: o.timeoutMs ?? 120_000, interactive: o.interactive,
      ...(o.idPrefix ? { idPrefix: o.idPrefix } : {}),
      launch: async (cwd) => {
        const l = cliInvocation('codex', 'codex', codexBriefArgs({ cwd, system: o.system, features: await codexFeatureNames() }))
        return { command: l.command, args: l.args, env: { ...cliInvocationEnv(PROBE_ENV, l), ...acct, DISABLE_AUTOUPDATER: '1' } }
      }
    })
  }
  if (cli === 'omp') {
    return createOneShotRunner({
      admit: admit(), taskName: o.taskName, parse: parseOmpText, timeoutMs: o.timeoutMs ?? 120_000, interactive: o.interactive,
      ...(o.idPrefix ? { idPrefix: o.idPrefix } : {}),
      launch: (cwd) => {
        const host = hostPaths()
        const bin = ompBinPathOrNull(host)
        if (!bin || !fs.existsSync(bin)) throw new FillError('notInstalled', 'omp binary not found')
        const choice = readOmpSetup(host.userData).provider
        const gate = ompLaunchGate({ provider: choice?.id })
        if (!gate.ok) throw new FillError('notLoggedIn', gate.message) // 还没选服务商 = 没设置好
        try { writeManagedConfig(host) } catch { /* 和会话一样每次先写一遍受管配置；写不了就用上次的 */ }
        // 模型：用户在 TAVO harness 设置里选的那个（<provider>/<model>）；没选就交给 omp 自己的默认
        return { command: bin, args: ompBriefArgs({ cwd, system: o.system, ...(choice?.model ? { model: choice.model } : {}) }), env: ompBaseEnv(host) }
      }
    })
  }
  return createCliRunner({
    admit: admit(),
    taskName: o.taskName,
    launch: (args) => {
      const l = cliInvocation('claude', 'claude', args)
      return { command: l.command, args: l.args, env: { ...cliInvocationEnv(PROBE_ENV, l), ...acct, DISABLE_AUTOUPDATER: '1' } }
    },
    // 补全那套参数 + 调用方的系统提示（无工具、无 MCP、不读用户级设置、关 hook、不落会话记录、haiku）
    args: [...claudeFillArgs(), '--system-prompt', o.system],
    timeoutMs: o.timeoutMs ?? 90_000,
    interactive: o.interactive
  })
}

const runners = new Map<BriefCli, RunModel>()
function runnerFor(cli: BriefCli): RunModel {
  const have = runners.get(cli)
  if (have) return have
  const r = oneShotRunner(cli, { system: BRIEF_SYSTEM_PROMPT, taskName })
  runners.set(cli, r)
  return r
}

/** 验收用：压低每日上限测「超限回退」。只在验收实例里认（同 verifyFillImmediate 的口径） */
function capOverride(): number | undefined {
  if (process.env.EAS_VERIFY !== '1' || app.isPackaged) return undefined
  const n = Number(process.env.EAS_BRIEF_CAP)
  return Number.isInteger(n) && n >= 0 ? n : undefined
}

/** 为一条汇报写简报；写完（成功或失败）调 onChanged 让界面刷新。不抛错 */
export function startBrief(id: string, onChanged: () => void): void {
  void produceBrief(id, {
    root: assistantRoot(), now: Date.now, lang: () => (currentLangValue() === 'en' ? 'en' : 'zh'),
    run: runnerFor, signal: abort.signal, cap: capOverride()
  }).then((changed) => { if (changed) onChanged() }).catch((e) => console.warn('[assistant] 简报没写成：', e instanceof Error ? e.message : e))
}
