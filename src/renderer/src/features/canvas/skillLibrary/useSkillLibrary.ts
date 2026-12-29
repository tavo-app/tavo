// 技能库五页共用的数据与动作（2026-12-21）。一份全量快照（skillLibrary:listAll）+ 发现设置 + 冲突状态 + 用量，
// 各页只从这里拿，不各拉各的：以前每页一份，在一页禁用了、另一页还是旧的。
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useStore } from '../../../store'
import { projectIdOfFrame } from '../../../store/canvasSlice'
import { soleFrameIdOfSel } from '../../../store/canvas/selKey'
import type { SkillDirEntry, SkillExposureState, SkillInfo, SkillLibrarySnapshot } from '../../../../../shared/types'
import type { ConflictAction, ConflictState } from '../../../../../shared/skillConflictTypes.ts'
import { isExemptSkill, isSkillExposed } from '../../../../../shared/skillExposure'
import { useT } from '../../../i18n.ts'
import { planSkillSections, type SkillSection } from '../skillSections'
import { useSkillUsage } from '../useSkillUsage'
import { useSkillWho } from '../useSkillWho'
import { mergeWhoTable } from '../skillWhoModel'
import { conflictWorld, type ConflictWorld } from './conflictWorld.ts'
import type { LibSkill } from './skillGroups.ts'

const CLAUDE_DIR = 'claude-global'
export type SkillTab = 'list' | 'usage' | 'fix' | 'scene' | 'map'
export interface SkillClip { path: string; name: string }

function useSelectedProject(): { id: string; name: string; path: string } | null {
  const canvasSel = useStore((s) => s.canvasSel)
  const frames = useStore((s) => s.canvas.frames)
  const projects = useStore((s) => s.projects)
  const viewMode = useStore((s) => s.viewMode)
  const activeProjectId = useStore((s) => s.activeProjectId)
  // 判据是「选中的东西在哪个 Frame 里」，不是「选中的是不是 Frame 本身」；分屏里没有画布选中，回退到激活的项目
  return useMemo(() => {
    const fid = viewMode === 'split' ? null : soleFrameIdOfSel(canvasSel)
    const id = viewMode === 'split' ? activeProjectId : fid ? projectIdOfFrame(frames, fid) : null
    return projects.find((p) => p.id === id) ?? null
  }, [canvasSel, frames, projects, viewMode, activeProjectId])
}

export function useSkillLibrary() {
  const t = useT()
  const project = useSelectedProject()
  const usage = useSkillUsage()
  const who = useSkillWho()
  const [dirs, setDirs] = useState<SkillDirEntry[]>([])
  const [dirId, setDirId] = useState<string | null>(null)
  const [snap, setSnap] = useState<SkillLibrarySnapshot | null>(null)
  const [loadErr, setLoadErr] = useState(false)
  const [expo, setExpo] = useState<SkillExposureState | null>(null)
  const [conflict, setConflict] = useState<ConflictState>({ records: [], plugins: [] })
  const [domains, setDomains] = useState<Record<string, string>>({})
  const [clip, setClip] = useState<SkillClip | null>(null)
  const [notice, setNotice] = useState<{ text: string; bad: boolean } | null>(null)

  const say = useCallback((text: string, bad = false): void => setNotice({ text, bad }), [])
  useEffect(() => {
    if (!notice) return
    const id = window.setTimeout(() => setNotice(null), 3600)
    return () => window.clearTimeout(id)
  }, [notice])

  const reload = useCallback(async (): Promise<void> => {
    try {
      const api = window.api.skillLibrary
      const [d, s, e, c, m] = await Promise.all([api.listDirs(), api.listAll(), api.getExposure(), window.api.skillConflicts.get(), api.getDomains()])
      setDirs(d); setSnap(s); setExpo(e); setConflict(c); setDomains(m); setLoadErr(false)
      setDirId((cur) => (d.some((x) => x.id === cur) ? cur : d[0]?.id ?? null))
    } catch { setLoadErr(true) }
  }, [])
  useEffect(() => { void reload() }, [reload])

  const dir = dirs.find((d) => d.id === dirId) ?? null
  const sections: SkillSection[] = useMemo(
    () => planSkillSections({ projectName: project?.name, projectPath: project ? `${project.path}/.claude/skills` : null, globalLabel: dir?.label, globalPath: dir?.path }),
    // t 进依赖：段的标注是按当前语言算的
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, dir, t]
  )
  const all = useMemo(() => snap?.skills ?? [], [snap])
  /** 列表页与冲突页的范围：选中的目录 + 当前项目 */
  const skills = useMemo(() => all.filter((s) => sections.some((x) => x.path === s.dir)), [all, sections])
  const byPath = useMemo(() => new Map(all.map((s) => [s.path, s])), [all])
  const plugins = useMemo(() => new Map<string, SkillInfo>(conflict.plugins.map((s) => [s.path, s])), [conflict.plugins])
  const exposed = useCallback((path: string): boolean => (expo ? isSkillExposed(expo, path) : true), [expo])

  const table = useMemo(() => mergeWhoTable(usage.data?.global ?? {}, who.who, 'global', null), [usage.data, who.who])
  const uses = useCallback((name: string): number => (Object.hasOwn(table, name) ? table[name].n : 0), [table])

  const world: ConflictWorld = useMemo(() => conflictWorld({
    // 插件只有 Claude Code 自己的：看 Codex 的目录时不拿来比
    skills: [...skills, ...(dirId === CLAUDE_DIR ? conflict.plugins : [])],
    records: conflict.records, exposed, isPlugin: (p) => plugins.has(p)
  }), [skills, conflict, plugins, dirId, exposed])

  /** 动作统一在这里：失败说原因，成功重拉一遍 */
  const run = useCallback(async (job: () => Promise<{ ok: boolean; error?: string } | void>, done?: string): Promise<boolean> => {
    try {
      const r = await job()
      if (r && !r.ok) { say(r.error || t('panels.skill.opFail'), true); return false }
      await reload()
      if (done) say(done)
      return true
    } catch { say(t('panels.skill.opFail'), true); return false }
  }, [reload, say, t])

  const act = {
    assign: (paths: string | string[], cat: string | null) =>
      run(() => window.api.skillLibrary.assignCategory(paths, cat), cat ? t('panels.skill.assigned', { cat }) : t('panels.skill.unassigned')),
    addCategory: (name: string) => run(() => window.api.skillLibrary.addCategoryName(name)),
    renameCategory: (from: string, to: string) => run(() => window.api.skillLibrary.renameCategory(from, to)),
    removeCategory: (name: string) => run(() => window.api.skillLibrary.removeCategoryName(name), t('panels.skill.catDeleted', { name })),
    disable: (s: LibSkill, off: boolean) => run(() => window.api.skillLibrary.setDisabled(s.path, off)),
    trash: (s: LibSkill) => run(() => window.api.skillLibrary.trash(s.path), t('panels.skill.usage.deleted')),
    paste: (dest: string) => clip ? run(() => window.api.skillLibrary.copySkill(clip.path, dest), t('panels.skill.pasted', { name: clip.name })) : Promise.resolve(false),
    /** 只对之后新开的 AI 对话生效：参数在起进程那一刻就定了 */
    expose: (s: SkillInfo, want: 'on' | 'off' | null) =>
      run(async () => { setExpo(await window.api.skillLibrary.setExposure(s.path, want)) }, t(want === null ? 'panels.skill.skillFollow' : want === 'on' ? 'panels.skill.skillOn' : 'panels.skill.skillOff', { name: s.name })),
    exposeAll: (on: boolean) =>
      run(async () => { setExpo(await window.api.skillLibrary.setExposeByDefault(on)) }, t(on ? 'panels.skill.exposeOnSaid' : 'panels.skill.exposeOffSaid')),
    place: (s: SkillInfo, sub: string | null) => run(async () => { setDomains(await window.api.skillLibrary.setDomain(s.path, sub)) }),
    addDir: async (): Promise<void> => {
      const picked = await window.api.skillLibrary.pickDir()
      if (!picked) return
      const had = new Set(dirs.map((d) => d.id))
      await run(async () => {
        const r = await window.api.skillLibrary.addDir(picked)
        const added = r.dirs.find((d) => !had.has(d.id))
        if (r.ok && added) { setDirs(r.dirs); setDirId(added.id) }
        return r
      })
    },
    /** 只从列表里拿掉，硬盘上那个目录不动 */
    removeDir: (id: string) => run(async () => { await window.api.skillLibrary.removeDir(id) }, t('panels.skill.dirRemoved')),
    /** 处理一处冲突。界面要先放完收起动画再更新，所以结果由调用方决定什么时候 commit */
    resolve: async (a: ConflictAction): Promise<(() => void) | null> => {
      try {
        const r = await window.api.skillConflicts.apply(a)
        if (!r.ok) { say(r.error || t('panels.skill.opFail'), true); return null }
        return () => { setExpo(r.exposure); setConflict((c) => ({ ...c, records: r.records })); void reload() }
      } catch { say(t('panels.skill.opFail'), true); return null }
    },
    undo: (id: string | null) => run(async () => {
      const r = await window.api.skillConflicts.undo(id)
      if (r.ok && r.kept?.length) say(t('panels.skill.cf.kept', { names: r.kept.map((p) => byPath.get(p)?.name ?? p).join(t('panels.skill.cf.sep')) }), true)
      return r
    })
  }

  return {
    project, dirs, dir, setDirId, sections, snap, loadErr, reload, all, skills, byPath, plugins, expo, exposed,
    categories: snap?.categoryNames ?? [], domains, uses, usage, who, world, records: conflict.records,
    clip, setClip, notice, say, act,
    /** 在这里改不了的：插件自带的、随应用分发的 */
    locked: (path: string): boolean => plugins.has(path) || isExemptSkill(path)
  }
}
export type SkillLib = ReturnType<typeof useSkillLibrary>
