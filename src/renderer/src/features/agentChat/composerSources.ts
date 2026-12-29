import type { Candidate, DictEntry } from './composerCandidates'
import { useStore } from '../../store'
import { createSwrCache } from '../../swrCache'
import { collectLeaves } from '../../layout'
import { t, getLang } from '../../i18n.ts'
import { userTermIdentity } from '../dict/userTermIdentity'
import { loadDictEn, localizeTerm, termName } from '../dict/dictEn'
import { isSkillExposed } from '../../../../shared/skillExposure'
import { skillInsertText } from './skillInsert'
import { pluginRowState, type PluginAttachCtx } from './pluginAttachPolicy'
import { attachEligibility } from '../../../../shared/attachEligibility.ts'

// Read-only sources. No writes, connections or CLI launches from candidate selection.
export async function loadDictionary(): Promise<DictEntry[]> {
  const terms = (await import('../dict/dictionary-bundle.json')).default.terms
  if (getLang() !== 'en') return terms
  // 英文界面：候选名（chip 标签）用英文名，插入的提示词用英文版；中文名留在 keywords 里，照样能 @ 中文搜到
  const en = await loadDictEn()
  return terms.map(term => {
    const loc = localizeTerm(term, en)
    return { ...loc, zh: termName(term, en), keywords: [term.zh, ...term.keywords] }
  })
}
export const loadUserDictionary = async (): Promise<DictEntry[]> =>
  (await window.api.fs.userTerms()).map(term => ({ ...term, ...userTermIdentity(term) }))
export async function loadFiles(cwd: string): Promise<Candidate[]> {
  if (!cwd) return []
  // Reuse the existing scanner's 20,000-entry/depth-8 bound and exclusions.
  // readDir also distinguishes an inaccessible root from a successful empty scan.
  const [files, rootEntries] = await Promise.all([window.api.fs.recentFiles(cwd, 20000, false), window.api.fs.readDir(cwd)])
  const folders = new Set(rootEntries.filter(e => e.isDir && !e.isHidden && !['node_modules', 'out', 'dist', 'build', 'release'].includes(e.name)).map(e => e.name + '/'))
  const quote = (s: string): string => /\s/.test(s) ? JSON.stringify(s) : s
  const rows: Candidate[] = files.map(f => {
    const parts = f.rel.replaceAll('\\', '/').split('/')
    for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join('/') + '/')
    return { id: `file:${f.rel}`, category: 'file', name: f.rel, description: f.name, insert: `@${quote(f.rel)}`, imagePath: /\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(f.rel) ? f.path : undefined }
  })
  return [...rows, ...[...folders].map(name => ({ id: `folder:${name}`, category: 'folder' as const, name, description: t('chat.picker.projectDir'), insert: `@${quote(name)}` }))]
}
// 项目文件候选的「先给旧的、后台刷新」（2026-11-24）：每次打开 @ 都重扫一遍磁盘（最多 2 万个文件）用户得干等，
// 现在按目录记下上一次的结果——再打开立刻有首屏，后台刷一份回来再换；同一目录同一时刻只扫一次。
const filesCache = createSwrCache<Candidate[]>({ max: 4, ttlMs: 10 * 60_000 })
/** 聚焦输入框时预热：缓存比这个新就不再扫（打开时的后台刷新不受它限制） */
export const FILES_PREWARM_MAX_AGE_MS = 30_000
export const peekFiles = (cwd: string): Candidate[] | undefined => (cwd ? filesCache.peek(cwd)?.value : undefined)
export const loadFilesFresh = (cwd: string): Promise<Candidate[]> => filesCache.fetch(cwd, () => loadFiles(cwd))
export const prewarmFiles = (cwd: string): void => { if (cwd) filesCache.prewarm(cwd, () => loadFiles(cwd), FILES_PREWARM_MAX_AGE_MS) }
/** 两份文件候选是不是同一批（刷新回来没变化就别换，免得白白重排、重画） */
export function sameCandidateIds(a: readonly Candidate[] | undefined, b: readonly Candidate[]): boolean {
  if (!a || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i].id !== b[i].id) return false
  return true
}
export async function loadSkills(ctx: { cli?: string; mode?: '/' | '@'; cwd?: string } = {}): Promise<Candidate[]> {
  const dirs = await window.api.skillLibrary.listDirs()
  // 「AI 自动发现」关掉的 skill：这里是它唯一的入口，标一句让用户知道它得靠点名。
  // 插进去的那句话由 skillInsertText 决定（Claude 在开头用 / 选就是原生 /名字，直接执行）。
  const expo = await Promise.resolve().then(() => window.api.skillLibrary.getExposure()).catch(() => null)
  const claudeDirs = [
    ...dirs.filter(d => d.id === 'claude-global').map(d => d.path),
    ...(ctx.cwd ? [ctx.cwd.replace(/[/\\]+$/, '') + '/.claude/skills'] : [])
  ]
  // 内置目录里常有用户机器上根本不存在的（没装 Codex、design-skills 已被搬走…）：不存在的当 0 个技能；
  // 真读不到（权限等）的跳过，只有**所有**目录都真读不到才算失败（2026-10-16：design-skills / motion-skills 目录没了，整份「技能读取失败」）
  let failed = 0
  const rows = await Promise.all(dirs.map(async d => {
    const r = await window.api.skillLibrary.list(d.path).catch(() => null)
    if (r && !r.ok && r.missing) return [] as Candidate[] // 目录不存在 = 没有技能，不算失败
    if (!r || !r.ok) { failed++; return [] as Candidate[] }
    return r.skills.filter(s => !r.disabled.includes(s.path)).map(s => {
      const name = s.name || s.path.replace(/[/\\]+$/, '').split(/[/\\]/).pop() || s.path
      const exposed = !expo || isSkillExposed(expo, s.path)
      // insert 是发给 AI 的原文（不翻译），规则见 skillInsert.ts；description 是界面文字，走词典
      return { id: `skill:${s.path}`, category: 'skill' as const, name, description: (exposed ? '' : t('chat.picker.needName')) + (s.description || t('chat.picker.installedSkill')), aliases: [s.path], insert: skillInsertText({ cli: ctx.cli, mode: ctx.mode, skillPath: s.path, name, exposed, claudeDirs }) }
    })
  }))
  if (dirs.length > 0 && failed === dirs.length) throw new Error(t('chat.picker.skillDirFail'))
  return [...new Map(rows.flat().map(c => [c.id, c])).values()]
}
export async function loadPlugins(cli: string, attach: PluginAttachCtx): Promise<Candidate[]> {
  const plugins = await window.api.plugins.list()
  // 总闸：只 @ 得到**开启的**插件（在「更多 › 插件」里关掉的不出现）
  return plugins.filter(p => (p.cli === cli || p.cli === 'eas') && p.enabled !== false).map((p): Candidate => {
    // 自家插件走统一判据（有工具 = 接进对话，只有面板 = 打开面板；系统插件照旧可接）；别家 CLI 的插件行为不变
    const hasTools = p.cli === 'eas' ? attachEligibility(p, {}).kind === 'tools' : !!p.mcpServers || !!p.mcp || !!p.remote
    const state = pluginRowState(p.id, attach)
    return {
      id: `plugin:${p.id}`, category: hasTools ? 'plugin' : 'app', name: p.displayName, description: p.description || p.name,
      insert: '使用插件「' + p.displayName + '」', // i18n-allow: 插入到输入框的文字，会发给 AI
      plugin: { name: p.name, displayName: p.displayName, ...(p.iconDataUrl ? { iconDataUrl: p.iconDataUrl } : {}), ...(p.brandColor ? { brandColor: p.brandColor } : {}), ...(p.cli === 'eas' ? { eas: true } : {}) },
      // 已接着：选中 = 打开 / 切到它的面板，不再接一遍（insert 照旧）；没接且接得上：选中 = 接上（纯面板的应用也走接入，
      // 进已接列表、不重启 CLI，P2 范围裁决 2）；接不上：灰着并说明具体原因
      ...(state.kind === 'bound' ? { openPluginId: p.id } : {}),
      ...(state.kind === 'blocked' ? { disabled: state.hintKey } : {}),
      ...(state.kind === 'attach' ? { attachPluginId: p.id, ...(hasTools ? {} : { panelOnly: true }) } : {})
    }
  })
}
export function browserCandidates(): Candidate[] {
  const s = useStore.getState()
  const panes = [...s.canvas.frames.flatMap(f => f.nodes.map(n => n.pane)), ...s.tabs.flatMap(t => collectLeaves(t.root).map(l => l.pane))]
  const rows = panes.flatMap(p => p?.kind === 'web' && p.url && /^https?:\/\//.test(p.url) ? [{ id: `browser:${p.url}`, category: 'browser' as const, name: p.title || p.url, description: p.url, insert: `参考网页 ${p.url}` }] : [])
  return [...new Map(rows.map(c => [c.id, c])).values()]
}
