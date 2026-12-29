// 「冲突」页的主进程通道（2026-12-21）：读状态、让 AI 写分工、应用、撤销、让 AI 真选一次。
// 写 SKILL.md 只经 deps.io（index.ts 给的，走 write.ts 的 planWriteSkillFile + skillWriteRoots），这里不自己碰盘。
// AI 只在用户点了按钮时调用；草稿不落盘，用户点「采用」才写。
import path from 'path'
import fs from 'fs'
import { guardedHandle } from '../ipcGuard'
import { currentLangValue } from '../../shared/i18n/current.ts'
import { t } from '../i18n.ts'
import type { SkillExposureState, SkillInfo } from '../../shared/types'
import {
  CONFLICT_AGENTS,
  type ConflictAgent, type ConflictApplyResult, type ConflictChooseResult, type ConflictProposeResult, type ConflictRecord, type ConflictState
} from '../../shared/skillConflictTypes.ts'
import { isExemptSkill } from '../../shared/skillExposure.ts'
import { chooseSkill, CHOOSE_SYSTEM, proposeSplit, SPLIT_SYSTEM, type SplitSide } from './conflictAi.ts'
import { sanitizeRecords, sanitizeSplit, undoAdds, writeAdds, type SkillFileIo } from './conflicts.ts'
import { scanPluginSkills } from './pluginSkills.ts'

export interface ConflictDeps {
  file: () => string
  home: () => string
  /** 用户自己的 skill（全部登记目录 + 项目目录） */
  ownSkills: () => SkillInfo[]
  io: SkillFileIo
  exposure: () => SkillExposureState
  setExposure: (skillPath: string, want: 'on' | 'off' | null) => SkillExposureState
}

export function registerSkillConflictHandlers(deps: ConflictDeps): void {
  const load = (): ConflictRecord[] => {
    try { return sanitizeRecords((JSON.parse(fs.readFileSync(deps.file(), 'utf8')) as { records?: unknown }).records) } catch { return [] }
  }
  /** 先写临时文件再改名：撤销全靠这份记录，写到一半断电不能把它弄没 */
  const save = (records: ConflictRecord[]): void => {
    const f = deps.file()
    const tmp = `${f}.${process.pid}.tmp`
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(tmp, JSON.stringify({ records }, null, 2))
    fs.renameSync(tmp, f)
  }
  const result = (ok: boolean, extra: Partial<ConflictApplyResult> = {}): ConflictApplyResult => ({ ok, records: load(), exposure: deps.exposure(), ...extra })
  const sides = (): Map<string, SplitSide> => {
    const m = new Map<string, SplitSide>()
    for (const s of deps.ownSkills()) m.set(s.path, { path: s.path, name: s.name, description: s.description, locked: isExemptSkill(s.path) })
    for (const s of scanPluginSkills(deps.home())) m.set(s.path, { path: s.path, name: s.name, description: s.description, locked: true })
    return m
  }
  const isAgent = (v: unknown): v is ConflictAgent => (CONFLICT_AGENTS as readonly unknown[]).includes(v)
  const runner = async (cli: ConflictAgent, system: string, name: string) => {
    // 动态引：briefService 牵着运行时调度那一串，面板没点 AI 之前不该为它付启动成本
    const { oneShotRunner } = await import('../assistant/briefService.ts')
    return oneShotRunner(cli, { system, taskName: () => name, idPrefix: 'skill-conflict', interactive: true, timeoutMs: 120_000 })
  }
  let abort = new AbortController()

  guardedHandle('skillConflicts:get', (): ConflictState => ({ records: load(), plugins: scanPluginSkills(deps.home()) }))

  guardedHandle('skillConflicts:cancel', (): void => { abort.abort(); abort = new AbortController() })

  guardedHandle('skillConflicts:propose', async (_e, raw: unknown): Promise<ConflictProposeResult> => {
    const o = (raw ?? {}) as { a?: unknown; b?: unknown; cli?: unknown; note?: unknown; previous?: unknown }
    const all = sides()
    const a = all.get(String(o.a)), b = all.get(String(o.b))
    if (!a || !b || a === b || !isAgent(o.cli)) return { ok: false, code: 'gone' }
    const { signal } = abort
    try {
      const run = await runner(o.cli, SPLIT_SYSTEM, t('panels.skill.cf.taskSplit'))
      return await proposeSplit(run, a, b, {
        lang: currentLangValue() === 'en' ? 'en' : 'zh', signal,
        ...(typeof o.note === 'string' ? { note: o.note } : {}),
        ...(sanitizeSplit(o.previous) ? { previous: sanitizeSplit(o.previous)! } : {})
      })
    } catch { return { ok: false, code: 'other' } }
  })

  guardedHandle('skillConflicts:choose', async (_e, raw: unknown): Promise<ConflictChooseResult> => {
    const o = (raw ?? {}) as { text?: unknown; cli?: unknown; paths?: unknown }
    if (typeof o.text !== 'string' || !o.text.trim() || !isAgent(o.cli) || !Array.isArray(o.paths)) return { ok: false, code: 'gone' }
    const all = sides()
    const list = o.paths.map((p) => all.get(String(p))).filter((s): s is SplitSide => !!s)
    if (!list.length) return { ok: false, code: 'gone' }
    const { signal } = abort
    try {
      return await chooseSkill(await runner(o.cli, CHOOSE_SYSTEM, t('panels.skill.cf.taskChoose')), o.text.trim(), list, signal)
    } catch { return { ok: false, code: 'other' } }
  })

  guardedHandle('skillConflicts:apply', (_e, raw: unknown): ConflictApplyResult => {
    const o = (raw ?? {}) as { t?: unknown; win?: unknown; lose?: unknown; a?: unknown; b?: unknown; splits?: unknown }
    const all = sides()
    const head = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, at: Date.now() }
    const gone = (): ConflictApplyResult => result(false, { error: t('panels.skill.cf.err.gone') })
    try {
      if (o.t === 'skip') {
        const a = all.get(String(o.a)), b = all.get(String(o.b))
        if (!a || !b || a === b) return gone()
        save([...load(), { ...head, t: 'skip', a: a.path, b: b.path }])
        return result(true)
      }
      if (o.t === 'pick') {
        const win = all.get(String(o.win)), lose = all.get(String(o.lose))
        if (!win || !lose || win === lose || lose.locked) return gone()
        const prev = deps.exposure().exposure[lose.path] ?? null
        // 先记账再改：记账失败就什么都没动；反过来会留下一个没法撤销的改动
        save([...load(), { ...head, t: 'pick', win: win.path, lose: lose.path, prev }])
        deps.setExposure(lose.path, 'off')
        return result(true)
      }
      if (o.t === 'ai' && Array.isArray(o.splits)) {
        const splits = o.splits.map(sanitizeSplit)
        if (!splits.length || splits.some((s) => !s || !all.has(s.a) || !all.has(s.b) || s.adds.some((x) => all.get(x.path)!.locked))) return gone()
        const ok = splits as NonNullable<(typeof splits)[number]>[]
        const w = writeAdds(ok, (p) => all.get(p)?.name ?? null, deps.io)
        if (!w.ok) return result(false, { error: w.detail || t('panels.skill.cf.err.write', { name: all.get(w.path)?.name ?? w.path, why: t(`panels.skill.cf.why.${w.error}`) }) })
        const rec: ConflictRecord = { ...head, t: 'ai', splits: ok, files: w.files }
        try { save([...load(), rec]) } catch (e) { undoAdds(rec, deps.io); throw e }
        return result(true)
      }
      return gone()
    } catch (e) { return result(false, { error: (e as Error).message }) }
  })

  guardedHandle('skillConflicts:undo', (_e, id: unknown): ConflictApplyResult => {
    const kept: string[] = []
    // 新的先撤：同一个描述可能被加过几句，倒着还原每一步都能对上原文
    for (const r of load().reverse()) {
      if (id !== null && r.id !== id) continue
      if (r.t === 'pick') {
        // 用户后来自己又改过这个 skill 的发现设置，就尊重他后改的
        if (deps.exposure().exposure[r.lose] === 'off' || !deps.exposure().exposeByDefault) deps.setExposure(r.lose, r.prev)
      } else if (r.t === 'ai') {
        const u = undoAdds(r, deps.io)
        kept.push(...u.kept)
        if (u.error) return result(false, { error: u.error, kept })
      }
      try { save(load().filter((x) => x.id !== r.id)) } catch (e) { return result(false, { error: (e as Error).message, kept }) }
    }
    return result(true, { kept: [...new Set(kept)] })
  })
}
