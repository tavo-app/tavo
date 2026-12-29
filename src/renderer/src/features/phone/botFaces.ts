// 手机上 Bot 的头像（2026-12-24）：和电脑同一张。名单里只给图 id，图走手机现成的 brands 动作（按 id 只取一次、存在手机上）。
//   · 动物头像 → bot-<动物>-<配色>；自己传的图 → bot-<版本号前 32 位>，换了图版本就变，手机自然会重取。
import type { BotIdentity } from '../../../../shared/projectBot.ts'
import { DEFAULT_BOT_PICTURE, botPictureParts, isBotAvatarPreset, type BotAvatarPreset } from '../../../../shared/botAvatar.ts'

export type FaceSource = { preset: BotAvatarPreset } | { projectId: string; botId: string; version: string }

export function faceOfBot(b: Pick<BotIdentity, 'id' | 'avatarPreset' | 'avatarVersion'>, projectId: string): { id: string; from: FaceSource } {
  const v = b.avatarVersion
  if (!b.avatarPreset && v && /^[a-f0-9]{32,}$/.test(v)) return { id: 'bot-' + v.slice(0, 32), from: { projectId, botId: b.id, version: v } }
  const preset = b.avatarPreset ?? DEFAULT_BOT_PICTURE
  return { id: 'bot-' + botPictureParts(preset).join('-'), from: { preset } }
}
/** 动物头像的 id 认得回来，不用先问过名单 */
export function presetOfFace(id: string): BotAvatarPreset | null {
  const v = id.startsWith('bot-') ? id.slice(4).replace('-', '~') : ''
  return isBotAvatarPreset(v) ? v : null
}

interface Art { transform: string; paths: readonly (readonly string[])[] }
/** 动物头像画成独立的一张 SVG（浅色那套配色）。图形与颜色都是随包的，没有用户输入 */
export function animalSvg(preset: BotAvatarPreset, art: Record<string, Art>, palettes: Record<string, readonly Record<string, string>[]>): string {
  const [animal, tint] = botPictureParts(preset), shape = art[animal], ink = palettes[tint][0]
  const body = shape.paths.map(([paint, d]) => `<path fill="${ink[paint]}" d="${d}"/>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 32 32"><rect width="32" height="32" fill="${ink.plate}"/><g transform="${shape.transform}">${body}</g></svg>`
}

/** 名单一到就问一次各项目的 Bot 资料；手机首页开着时约 6 秒来一次，30 秒内不重复问 */
export function createBotFaces(list: (projectId: string) => Promise<readonly BotIdentity[]>, now: () => number = Date.now) {
  const seen = new Map<string, { at: number; ids: Map<string, string> }>(), sources = new Map<string, FaceSource>()
  return {
    async load(projects: Iterable<string>): Promise<(projectId: string, botId: string) => string | undefined> {
      await Promise.all([...new Set(projects)].map(async (p) => {
        const hit = seen.get(p)
        if (hit && now() - hit.at < 30_000) return
        const bots = await list(p).catch(() => null)
        if (!bots) return
        seen.set(p, { at: now(), ids: new Map(bots.map((b) => { const f = faceOfBot(b, p); sources.set(f.id, f.from); return [b.id, f.id] })) })
      }))
      return (p, b) => seen.get(p)?.ids.get(b)
    },
    source: (id: string): FaceSource | null => { const preset = presetOfFace(id); return preset ? { preset } : sources.get(id) ?? null }
  }
}
