// 影子模式在 Electron 主进程里的接线：把路径、事实、插件表绑给 shadow.ts。
// 调用方（agentChat/session.ts）**不使用返回值、不依赖它成功** —— 本函数永远不抛，也不改任何传入的字符串。
// charterMode 默认 legacy：此时每次调用只读一个很小的 userData/charter-mode.json 就返回。
import { app } from 'electron'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { ASK_FIRST_PROMPT, OUTPUT_STYLE_PROMPT, replyLanguagePrompt } from '../../shared/agentChat.ts'
import { CHANNELS } from '../../shared/charter/channels.ts'
import { parseRegistry } from '../../shared/charter/registry.ts'
import type { CharterCli } from '../../shared/charter/types.ts'
import { capabilityFacts } from '../mcpBridge.ts'
import { findPlugin } from '../plugins/plugins.ts'
import { localizeForPrompt } from '../plugins/pluginDeclGuidance.ts'
import { readBases } from '../wiki/paths.ts'
import { createShadow, type ShadowEnv } from './shadow.ts'

const shadow = createShadow()
const env = (): ShadowEnv => ({
  userData: app.getPath('userData'),
  loadRegistry: () => parseRegistry(JSON.parse(readFileSync(path.join(capabilityFacts().bundleRoot, 'charter', 'registry.json'), 'utf8'))),
  facts: capabilityFacts,
  pluginInfo: (id) => localizeForPrompt(id ? findPlugin(id) : undefined), // 与旧拼装同口径（按界面语言换插件名），对账两边别一个中文一个英文
  wikiBaseNames: () => readBases().map((b) => b.name)
})

export interface ChatShadowArgs {
  sessionId: string
  cli: string
  /** 设置里「先问再做」是否打开 */
  askFirst: boolean
  /** 旧拼装实际送出的能力指引全文（能力块 + 时间线 + 执行清单，已拼好） */
  capabilityGuidance: string
  timeline: string
  executionPlan: string
  role: { contract?: string; boardText?: string; roleDocs?: string }
  /** 已接插件的 id（按接入顺序）；只传旧拼装实际出了绑定行的那些（找得到、没停用），对账才不会平白多出差异 */
  pluginIds?: readonly string[]
  /** 旧拼装实际带的「插件路由」段（后台会话没有；已接插件时与绑定行共用 900 字预算），**惰性函数**：只有影子模式真的在跑时才由 shadow.ts 在它的 try 里调用；
   *  默认 legacy 模式不调用，抛错也不外泄。不传 = 没有 */
  routes?: () => string
  bizoneOnDemand: boolean
}

export function charterShadowChat(a: ChatShadowArgs): void {
  try {
    if (!Object.hasOwn(CHANNELS, a.cli)) return
    const cli = a.cli as CharterCli
    // 旧拼装的事实（claude.ts）：只有 Claude 会带输出风格和「先问再做」；Codex / omp 都不带。
    const claude = cli === 'claude'
    shadow.run(env(), {
      sessionId: a.sessionId, cli,
      legacy: { outputStyle: claude ? OUTPUT_STYLE_PROMPT : '', askFirst: claude && a.askFirst ? ASK_FIRST_PROMPT : '', capabilityGuidance: a.capabilityGuidance },
      askFirstSetting: a.askFirst, replyLanguage: replyLanguagePrompt(), role: a.role,
      executionPlan: a.executionPlan, timeline: a.timeline, pluginIds: a.pluginIds, routes: a.routes, bizoneOnDemand: a.bizoneOnDemand
    })
  } catch { /* 影子模式不许影响会话 */ }
}
