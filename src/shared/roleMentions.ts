// Bot 对话里 @ 了哪几个存档角色：主进程（告诉协调者派给谁）与渲染层（候选、芯片）共用的唯一判据。
// 芯片以文字为载体（和 @机器 一样）：不另传编号，草稿、排队、重发、手机打的字都自动算数。边界规则用 refTokens 那一份。
import type { AgentRole } from './types.ts'
import { findRefTokens } from './refTokens.ts'
import { rolesZh } from './i18n/dict/roles.zh.ts'
import { rolesEn } from './i18n/dict/roles.en.ts'

export type MentionRole = Pick<AgentRole, 'id' | 'name' | 'builtin'>

/** 这个角色认哪几个名字：存着的名字；内置且没改过名的，中英两种写法都认（换了界面语言，旧草稿照样算数） */
export function roleNames(r: MentionRole): string[] {
  const f = factoryNames(r)
  return [...new Set(f ? [r.name, f.zh, f.en] : [r.name])].map((n) => n.trim()).filter(Boolean)
}
/** 内置且没改过名的：出厂的中英两个名字 */
function factoryNames(r: MentionRole): { zh: string; en: string } | null {
  const key = `roles.b.${r.id}.name` as keyof typeof rolesZh
  const zh = rolesZh[key], en = rolesEn[key as keyof typeof rolesEn]
  return r.builtin && !!zh && (r.name === zh || r.name === en) ? { zh, en } : null
}
/** 用户在这种界面语言里看到的名字（渲染层显示仍用 roleText） */
export const roleNameIn = (r: MentionRole, lang: 'zh' | 'en'): string => factoryNames(r)?.[lang] ?? r.name

export interface RoleHit<R> { role: R; /** 正文里写的那个名字 */ name: string }

/** 按正文里第一次出现的顺序，一个角色只算一次。重名时自建的优先：用户自己起的名字更可能是他要的那个 */
export function roleMentions<R extends MentionRole>(text: string, roles: readonly R[]): RoleHit<R>[] {
  const byName = new Map<string, R>()
  for (const r of [...roles.filter((x) => !x.builtin), ...roles.filter((x) => x.builtin)])
    for (const n of roleNames(r)) if (!byName.has(n)) byName.set(n, r)
  const out: RoleHit<R>[] = []
  for (const { ref } of findRefTokens(text, [...byName].map(([name, role]) => ({ raw: '@' + name, name, role }))))
    if (!out.some((h) => h.role.id === ref.role.id)) out.push({ role: ref.role, name: ref.name })
  return out
}

/** 给协调者的说明。仍走 team_spawn 的确认卡：@ 是点名派给谁，不是跳过确认 */
export function roleMentionNote(hits: readonly RoleHit<MentionRole>[]): string | null {
  if (!hits.length) return null
  const who = hits.map((h) => `「${h.name}」（role_id=${h.role.id}）`).join('、') // i18n-allow: 发给模型的点名说明
  return `【宿主说明】用户在这句话里用 @ 点名了 ${who}：这件事要交给点名的角色做，别自己做完，也别换人。还没在队里就用 team_spawn 按上面的 role_id 派（会弹确认卡）；已经在队里就用 team_send 交给他。只是在问这个角色的情况、没有要派的活时，照常回答。` // i18n-allow: 发给模型的点名说明
}
