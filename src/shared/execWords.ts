// 一步动作写成给人看的字：动作词 + 对象，以及用时怎么写。摘要行、明细行、时间线、协作、手机对话共用这一份，别各写各的。
import type { ExecAct, ExecAction } from './execAction.ts'
import type { I18nKey, T } from './i18n/index.ts'
import { toolTitle } from './pluginExecLayout.ts'

export interface Words { verb: string; target: string }

const VERB: Record<ExecAct, I18nKey | null> = {
  read: 'chat.act.read', search: 'chat.act.search', web: 'chat.act.web', image: 'chat.act.image', edit: 'chat.act.edit', write: 'chat.act.write',
  create: 'chat.act.create', delete: 'chat.act.delete', run: 'chat.act.run', test: 'chat.act.test', check: 'chat.act.check', build: 'chat.act.build',
  install: 'chat.act.install', git: 'chat.act.git', commit: 'chat.act.commit', push: 'chat.act.push', agent: 'chat.act.agent', assign: 'chat.act.assign', skill: 'chat.act.skill',
  wait: 'chat.act.wait', ask: 'chat.act.ask', plan: 'chat.act.plan', message: 'chat.act.message', compact: 'chat.act.compact', mcp: 'chat.act.mcp',
  tool: null // 认不出是什么动作：原来的标签自己就是一句话，不硬加动词
}
/** `server`：第三方 MCP 的名字，写在工具名前面；本应用自己的不写 */
export function actWords(a: ExecAction, tr: T, server?: string): Words {
  const key = VERB[a.act]
  const name = a.act === 'mcp' ? [server && server !== 'eas-term' ? server : '', toolTitle(a.target)].filter(Boolean).join(' · ') : a.target
  return { verb: key ? tr(key) : '', target: a.more ? tr('chat.act.more', { target: name, n: a.more }) : name }
}
/** 工具属于哪个 MCP 服务器：Codex / omp 单独给，Claude 写在全名里 */
export const toolServer = (tool: { name: string; server?: string } | undefined): string | undefined =>
  tool && (tool.server ?? /^mcp__(.+?)__/.exec(tool.name)?.[1])
export const wordsText = (w: Words): string => [w.verb, w.target].filter(Boolean).join(' ')

/** 用时。`fine` = 不到 10 秒时带一位小数（单独一步的用时）；整段的用时不带，跳得太碎 */
export function durText(ms: number, tr: T, fine = false): string {
  if (fine && ms < 9950) return tr('chat.dur.ms', { s: Math.max(0.1, Math.round(ms / 100) / 10) })
  const s = Math.max(1, Math.round(ms / 1000))
  if (s < 60) return tr('chat.dur.ms', { s })
  const m = Math.floor(s / 60)
  if (m < 60) return s % 60 ? tr('chat.dur.mTight', { m, s: s % 60 }) : tr('chat.dur.m', { m })
  const min = Math.round(s / 60), h = Math.floor(min / 60)
  return min % 60 ? tr('chat.dur.hm', { h, m: min % 60 }) : tr('chat.dur.h', { h })
}
