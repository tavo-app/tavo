// 多画布空间的全部「归属 / 可见」判断。纯函数、零 import（主进程、渲染层、node --test 共用）。
//
// 规则只有一份，写在这里：
//  · 项目属于 project.spaceId；失效或缺失 → 第一个空间（启动迁移会把缺失的补写上）
//  · 顶层 Frame 跟它的项目；子 Frame 跟顶层；没有活项目的 Frame 用自己的 frame.spaceId
//  · 自由节点 / 标记 / 待办清单各自带 spaceId，缺失 = 第一个空间
// 渲染、框选、fit、小地图、落点计算用 visibleFrameIds；按 id 查找东西的地方不要用它 ——
// 通知、MCP、跳转都需要找得到后台空间里的东西。

export const DEFAULT_SPACE_ID = 'default'

/** 空间的「身份色」。不是强调色，不参与主题（见 15-视觉令牌 规矩 ⑤ 的判据） */
export const SPACE_COLORS: readonly string[] = [
  '#7dd3fc', '#6ee7b7', '#fcd34d', '#fda4af', '#c4b5fd', '#f0abfc', '#a3e635', '#a3a3a3'
]

export type SpaceView = 'canvas' | 'split' | 'board' | 'gantt'
const VIEWS = new Set<string>(['canvas', 'split', 'board', 'gantt'])

export interface Space {
  id: string
  /** 默认空间存空串，显示时按语言取名（spaceLabel） */
  name: string
  color?: string
  /** 切进这个空间时自动切到的视图；未设 = 保持当前 */
  defaultView?: SpaceView
  /** 团队空间标记；没有 kind 的空间行为完全不变 */
  kind?: 'team'
  /** 参与者的 key = 对方房间的 tunnelId */
  team?: { role: TeamRole; key?: string }
}

export type TeamRole = 'host' | 'peer'

export const isTeamSpace = (s: Space | undefined | null): s is Space & { kind: 'team'; team: { role: TeamRole; key?: string } } =>
  !!s && s.kind === 'team' && !!s.team

/** 内测阶段：每个用户最多建这么多个团队空间（按房主角色算，参与别人的团队不占额度）。
 *  之后做付费会从这里放开，渲染层与主进程两处创建入口都按它判（见 spacesSlice.createTeamSpace / main/room/index.ts room:create） */
export const TEAM_SPACE_HOST_LIMIT = 1

/** 当前用户以房主身份创建的团队空间数量 */
export const hostTeamSpaceCount = (spaces: readonly Space[]): number =>
  spaces.filter((s) => isTeamSpace(s) && s.team.role === 'host').length

export interface FrameLike {
  id: string
  projectId: string | null
  parentId?: string | null
  spaceId?: string
}
export interface ProjectLike {
  id: string
  spaceId?: string
}

const NAME_MAX = 40

export function sanitizeSpaces(raw: unknown): Space[] {
  const list = Array.isArray(raw) ? raw : (raw as { spaces?: unknown } | null)?.spaces
  const out: Space[] = []
  const seen = new Set<string>()
  if (Array.isArray(list)) {
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const r = item as Record<string, unknown>
      if (typeof r.id !== 'string' || !r.id.trim()) continue
      const id = r.id.trim().slice(0, 64)
      if (seen.has(id)) continue
      seen.add(id)
      const s: Space = { id, name: typeof r.name === 'string' ? r.name.trim().slice(0, NAME_MAX) : '' }
      if (typeof r.color === 'string' && SPACE_COLORS.includes(r.color)) s.color = r.color
      if (typeof r.defaultView === 'string' && VIEWS.has(r.defaultView)) s.defaultView = r.defaultView as SpaceView
      // 团队标记：kind 与合法 role 缺一不可，否则两个字段都不写（退化成普通空间）
      const tm = r.team as Record<string, unknown> | null | undefined
      if (r.kind === 'team' && tm && typeof tm === 'object' && (tm.role === 'host' || tm.role === 'peer')) {
        s.kind = 'team'
        s.team = { role: tm.role }
        if (typeof tm.key === 'string' && /^[0-9a-f]{32}$/.test(tm.key)) s.team.key = tm.key
      }
      out.push(s)
    }
  }
  return out.length ? out : [{ id: DEFAULT_SPACE_ID, name: '' }]
}

export function resolveSpaceId(id: string | null | undefined, spaces: readonly Space[]): string {
  return id && spaces.some((s) => s.id === id) ? id : spaces[0].id
}

export function isDanglingSpaceId(id: string | null | undefined, spaces: readonly Space[]): boolean {
  return !!id && !spaces.some((s) => s.id === id)
}

export function spaceOfProject(p: { spaceId?: string }, spaces: readonly Space[]): string {
  return resolveSpaceId(p.spaceId, spaces)
}

export function rootFrameOf<F extends FrameLike>(frames: readonly F[], frameId: string): F | undefined {
  let cur = frames.find((f) => f.id === frameId)
  // 32 步封顶：parentId 成环的坏档不能把渲染卡死
  for (let i = 0; cur?.parentId && i < 32; i++) {
    const parent = frames.find((f) => f.id === cur!.parentId)
    if (!parent) break
    cur = parent
  }
  return cur
}

export function spaceOfFrame(
  frameId: string,
  frames: readonly FrameLike[],
  projects: readonly ProjectLike[],
  spaces: readonly Space[]
): string {
  const root = rootFrameOf(frames, frameId)
  if (!root) return spaces[0].id
  const p = root.projectId ? projects.find((x) => x.id === root.projectId) : undefined
  return resolveSpaceId(p ? p.spaceId : root.spaceId, spaces)
}

export function visibleFrameIds(
  frames: readonly FrameLike[],
  projects: readonly ProjectLike[],
  spaces: readonly Space[],
  activeSpaceId: string
): Set<string> {
  const active = resolveSpaceId(activeSpaceId, spaces)
  const out = new Set<string>()
  for (const f of frames) if (spaceOfFrame(f.id, frames, projects, spaces) === active) out.add(f.id)
  return out
}

export function inActiveSpace(item: { spaceId?: string }, spaces: readonly Space[], activeSpaceId: string): boolean {
  return resolveSpaceId(item.spaceId, spaces) === resolveSpaceId(activeSpaceId, spaces)
}

export function orphanFrameIds(frames: readonly FrameLike[], projects: readonly ProjectLike[]): string[] {
  return frames
    .filter((f) => !f.parentId && !(f.projectId && projects.some((p) => p.id === f.projectId)))
    .map((f) => f.id)
}

/**
 * 一个空间里「住着什么」：项目、没有活项目的顶层 Frame（孤儿）、自由物件。
 * **没写 spaceId 的孤儿 / 自由物件按 resolveSpaceId 归到第一个空间** —— 删第一个空间时它们也算里面的东西。
 * deleteSpace 与管理器的「要不要选去处」共用这一个口径。
 */
export function spaceContents(
  spaceId: string,
  data: {
    projects: readonly { id: string; spaceId?: string }[]
    frames: readonly FrameLike[]
    free: readonly { spaceId?: string }[]
  },
  spaces: readonly Space[]
): { projectIds: string[]; orphanIds: string[]; freeCount: number } {
  const projectIds = data.projects.filter((p) => spaceOfProject(p, spaces) === spaceId).map((p) => p.id)
  const orphanSet = new Set(orphanFrameIds(data.frames, data.projects))
  const orphanIds = data.frames.filter((f) => orphanSet.has(f.id) && resolveSpaceId(f.spaceId, spaces) === spaceId).map((f) => f.id)
  const freeCount = data.free.filter((x) => resolveSpaceId(x.spaceId, spaces) === spaceId).length
  return { projectIds, orphanIds, freeCount }
}

export function spaceLabel(s: Space, defaultLabel: string): string {
  if (s.name) return s.name
  return s.id === DEFAULT_SPACE_ID ? defaultLabel : s.id
}

export function nameProblem(spaces: readonly Space[], id: string | null, name: string): 'empty' | 'duplicate' | null {
  const n = name.trim()
  if (!n) return 'empty'
  return spaces.some((s) => s.id !== id && s.name.trim() === n) ? 'duplicate' : null
}

export function cycleSpaceId(spaces: readonly Space[], activeSpaceId: string, dir: 1 | -1): string {
  const i = Math.max(0, spaces.findIndex((s) => s.id === resolveSpaceId(activeSpaceId, spaces)))
  return spaces[(i + dir + spaces.length) % spaces.length].id
}

function parentName(p: string): string {
  const parts = p.split(/[\\/]+/).filter(Boolean)
  return parts.length >= 2 ? parts[parts.length - 2] : ''
}

const SUGGEST_MAX_GROUPS = 5

/**
 * 按父目录聚类给「按文件夹分组」的建议。只收 ≥2 个项目的组（单个项目留在原处，免得一堆只有一个项目的空间），
 * 最多 5 组、大组在前；不足两组就不建议（只有一组时分出去没有意义）。
 */
export function suggestByFolder(projects: readonly { id: string; path: string }[]): { name: string; projectIds: string[] }[] {
  const groups = new Map<string, string[]>()
  for (const p of projects) {
    const k = parentName(p.path)
    if (!k) continue
    groups.set(k, [...(groups.get(k) ?? []), p.id])
  }
  const out = [...groups]
    .map(([name, projectIds]) => ({ name, projectIds }))
    .filter((g) => g.projectIds.length >= 2)
    .sort((a, b) => b.projectIds.length - a.projectIds.length)
    .slice(0, SUGGEST_MAX_GROUPS)
  return out.length < 2 ? [] : out
}
