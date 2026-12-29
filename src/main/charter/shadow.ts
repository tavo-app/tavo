// 影子模式：在现有拼装点旁边算一份新纲领，和旧文字对账，只往本机日志写一行。
// 铁律（shadow.test.ts 逐条钉着）：
//  · 不改任何 CLI 实际收到的文字——这里只收不可变的字符串，返回值调用方不使用；
//  · 任何异常都吞掉（最多留一行失败记录），绝不影响会话启动；
//  · 不联网、不进遥测；日志里没有提示词正文，只有字数、规则 id、通道和时间；
//  · charterMode 不是 shadow 时（默认 legacy）整条路径什么都不做、不建文件。
// 不 import electron：路径和事实都从 ShadowEnv 注入，electron 侧在 hook.ts。
import { appendFileSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { buildCharter, passthroughFor } from '../../shared/charter/build.ts'
import { CHANNELS } from '../../shared/charter/channels.ts'
import { coverage } from '../../shared/charter/legacyRules.ts'
import { charterPlugin, type DeclSource } from '../../shared/charter/pluginDecl.ts'
import type { CharterCli, CharterPlugin, Registry } from '../../shared/charter/types.ts'
import { ASK_FIRST_PROMPT } from '../../shared/agentChat.ts'
import { effectiveMode, readCharterMode } from './mode.ts'

export const LOG_FILE = 'charter-shadow.log'
export const LOG_MAX_BYTES = 256 * 1024

export interface ShadowEnv {
  userData: string
  loadRegistry: () => Registry
  facts: () => { prefs: { workbench: boolean; bizone: boolean; guidance: boolean }; directory: string; version: string; bizoneInstalled: boolean }
  pluginInfo: (pluginId: string | undefined) => DeclSource | undefined
  /** 已连接知识库的名称（旧拼装现网会写进能力指引，对账时新纲领也要带，否则平白多出一条差异） */
  wikiBaseNames?: () => string[]
  /** 本地手装插件的声明要不要也算进来（HOST-ASKS 第 3 条的开发期开关）。**不给就是 false**，和旧行为一致；
   *  影子模式是拿来和旧拼装对账的，两边得用同一个值，否则对账会平白多出差异 */
  allowLocalDecl?: boolean
  now?: () => Date
}

export interface ShadowRequest {
  sessionId: string
  cli: CharterCli
  /** 旧拼装实际送出去的、由 Eas-Term 自己产出的那几段（不含角色/协同板/回答语言） */
  legacy: { outputStyle: string; askFirst: string; capabilityGuidance: string }
  /** 设置里「先问再做」是否打开（新纲领对三家都带，旧拼装只有 Claude 带——差异会记成 added） */
  askFirstSetting: boolean
  replyLanguage: string
  role: { contract?: string; boardText?: string; roleDocs?: string }
  executionPlan: string
  timeline: string
  /** 这条对话已接的插件 id（按接入顺序；P2 起可多个）。旧拼装实际出了绑定行的那些——找不到 / 已停用的插件旧拼装不出行，调用方也别传 */
  pluginIds?: readonly string[]
  /** 旧拼装实际带的「插件路由」段（routesFor 的结果：已接插件时与绑定行共用 900 字预算）；后台会话（团队 / 定时）没有，没有就不传。
   *  **惰性函数**：过了 legacy 闸门、确定要对账时才调用（在下面 run 的 try 里）；默认 legacy 模式下永远不会被调 */
  routes?: () => string
  bizoneOnDemand: boolean
}

export interface ShadowRecord {
  cli: CharterCli
  legacyChars: number
  charterChars: number
  missing: string[]
  added: string[]
  /** 进了插件段的插件 id（按接入顺序；本地手装 / 没声明的不在里面） */
  plugins: string[]
}

const len = (s: string): number => [...s].length

/** 失败记录不带文件路径（路径里有用户名）：带错误码的只记码，其它消息里的路径换成 <path>。 */
function safeError(e: unknown): string {
  const code = e && typeof e === 'object' ? (e as { code?: unknown }).code : undefined
  if (typeof code === 'string' && /^[A-Z0-9_]{2,40}$/.test(code)) return code
  const msg = e instanceof Error ? e.message : String(e)
  return msg.replace(/(?:[A-Za-z]:)?[\\/][^\s'"，。]+/g, '<path>').slice(0, 200)
}

export function createShadow() {
  const seen = new Set<string>()
  function log(env: ShadowEnv, entry: Record<string, unknown>): void {
    try {
      const file = join(env.userData, LOG_FILE)
      try { if (statSync(file).size > LOG_MAX_BYTES) renameSync(file, file + '.1') } catch { /* 还没有日志 */ }
      appendFileSync(file, JSON.stringify(entry) + '\n')
    } catch { /* 日志写不进去也不能影响会话 */ }
  }
  return {
    run(env: ShadowEnv, req: ShadowRequest): ShadowRecord | undefined {
      const t = (env.now ?? (() => new Date()))().toISOString()
      try {
        if (effectiveMode(readCharterMode(env.userData)) !== 'shadow') return undefined
        const key = `${req.sessionId}:${req.cli}`
        if (seen.has(key)) return undefined
        seen.add(key)
        const registry = env.loadRegistry()
        const facts = env.facts()
        // 逐个取已接插件；本地手装 / 没声明的 charterPlugin 返回 undefined，和旧拼装一样不进插件段
        const plugins = (req.pluginIds ?? [])
          .map((id) => { const info = env.pluginInfo(id); return info ? charterPlugin(info, { allowLocal: env.allowLocalDecl === true }) : undefined })
          .filter((p): p is CharterPlugin => !!p)
        const channel = CHANNELS[req.cli]
        const result = buildCharter({
          registry, channel, run: 'chat', replyLanguage: req.replyLanguage,
          askFirst: req.askFirstSetting ? ASK_FIRST_PROMPT : '',
          prefs: facts.prefs, guidanceDir: facts.directory, version: facts.version, wikiBaseNames: env.wikiBaseNames?.() ?? [],
          bizone: { installed: facts.bizoneInstalled, onDemand: req.bizoneOnDemand },
          plugins, routes: req.routes?.() ?? '', executionPlan: req.executionPlan, timeline: req.timeline,
          role: passthroughFor(channel, req.role)
        })
        // 对账只比 Eas-Term 自己产出的那几段；角色/协同板/回答语言是原样透传，不参与
        const owned = new Set(['core', 'askFirst', 'capabilities', 'executionPlan', 'timeline', 'plugin', 'pluginRoutes'])
        const charterOwned = result.parts.filter((p) => owned.has(p.id)).map((p) => p.text).join('\n')
        const legacyOwned = [req.legacy.outputStyle, req.legacy.askFirst, req.legacy.capabilityGuidance].filter(Boolean).join('\n')
        const cov = coverage(legacyOwned, charterOwned, { guidanceDir: facts.directory })
        const sizes: Record<string, number> = {}
        for (const p of result.parts) sizes[p.id] = len(p.text)
        const record: ShadowRecord = {
          cli: req.cli, legacyChars: len(legacyOwned), charterChars: len(charterOwned),
          missing: cov.missing.map((m) => m.id), added: cov.added.map((m) => m.id), plugins: plugins.map((p) => p.id)
        }
        log(env, { t, v: 1, cli: req.cli, run: 'chat', legacyChars: record.legacyChars, charterChars: record.charterChars, ownedChars: result.ownedChars, parts: sizes, overBudget: result.overBudget, kept: cov.kept, missing: record.missing, added: record.added, plugins: record.plugins })
        return record
      } catch (e) {
        log(env, { t, v: 1, cli: req.cli, error: safeError(e) })
        return undefined
      }
    }
  }
}
