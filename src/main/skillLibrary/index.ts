import { tm } from '../../shared/i18n/current.ts'
import { guardedHandle } from '../ipcGuard'
import { app, dialog, shell } from 'electron'
import fs from 'fs'
import path from 'path'

import type {
  SkillCategorizeResult,
  SkillCategoryGroup,
  SkillCopyResult,
  SkillDirAddResult,
  SkillDirEntry,
  SkillDisableResult,
  SkillExposureState,
  SkillLibrarySnapshot,
  SkillListResult
} from '../../shared/types'
import { realResolve } from '../fileAccess/fsGuard'
import { resolveBuiltinDirs, mergeDirs, planAddDir, planRemoveDir } from './dirs'
import { scanSkillDir } from './scan'
import {
  groupByCategory,
  sanitizeCategoryAssignment,
  sanitizeCategoryNames,
  renameCategory,
  CATEGORY_NAME_MAX,
  UNCATEGORIZED
} from './category'
import { sanitizeDisabled, applyDisabled } from './disabled'
import { applyExposure, sanitizeExposureConfig, type Exposure } from './exposure'
import { copySkillDir, planCopySkill, planTrashSkill, planWriteSkillFile } from './write'
import { applySkillMetaEdit } from './parse'
import { dropSkillResidue } from './residue'
import { registerSkillConflictHandlers } from './conflictIpc'
import { isSubdomainId } from '../../shared/skillPlacement.ts'
import { t } from '../i18n.ts'
import type { ScenarioPack } from '../../shared/scenarioTaxonomy.ts'
import { scenarioDefaultPacks } from '../../shared/scenarioTaxonomy.ts'
import { readCustomPacks, handleCreateCustomPack, handleDeleteCustomPack, readReferencedRemote, toggleReferencedRemote } from '../scenarioPacks.ts'

/** 面板自己的配置：自定义目录列表 + skill 分类 + 临时禁用清单，同一份文件。
 *  三样都跟用户硬盘上的 skill 文件无关——加/删目录只是记「面板下次去哪看」，
 *  分类和禁用是本软件视图里的标记。 */
interface StoredConfig {
  customDirs?: SkillDirEntry[]
  categories?: Record<string, string>
  disabled?: string[]
  /** 用户自建的分类名（含还没有成员的空分类）。没有它，新建的分类建完就没了。 */
  categoryNames?: string[]
  /** 「自动发现」全局开关，缺省 true。见 exposure.ts */
  exposeByDefault?: boolean
  /** 单个 skill 的「自动发现」例外（skill 路径 → on/off）。见 exposure.ts */
  exposure?: Record<string, Exposure>
  /** 用户在地图上改过位置的 skill（skill 路径 → 子域 id）。没有条目 = 自动归类，见 shared/skillPlacement.ts */
  domains?: Record<string, string>
}

/** 项目根列表：跟 fsGuard 一样直接读 projects.json，不从 projects.ts 导入——
 *  边界必须在任何时候都能独立算出来，不依赖别处的模块初始化顺序。 */
function projectRoots(): string[] {
  try {
    const raw = fs.readFileSync(path.join(app.getPath('userData'), 'projects.json'), 'utf8')
    const list = JSON.parse(raw) as { path?: string }[]
    if (!Array.isArray(list)) return []
    return list.map((p) => p?.path).filter((p): p is string => typeof p === 'string' && !!p)
  } catch {
    return []
  }
}

/**
 * 允许写的 skill 根（全部 realpath 过）：已登记的 skill 目录 + 每个项目的
 * `<项目>/.claude/skills`。后者要算进来，是因为面板选中项目 Frame 时看的就是它，
 * 「把全局 skill 复制进这个项目」是这个功能最常见的用法之一。
 *
 * realpath：symlink 会让任何字符串前缀比对形同虚设。用 fsGuard 里既有的 realResolve
 * （它能处理「目标还不存在，退到最深的真实祖先」这种情况），不另写一份。
 */
function skillWriteRoots(): string[] {
  const roots = [
    ...allDirs().map((d) => d.path),
    ...projectRoots().map((p) => path.join(p, '.claude', 'skills'))
  ]
  return [...new Set(roots.map(realResolve))]
}

/** 用量采集用的 skill 根：已登记目录 + 每个项目的 <项目>/.claude/skills。**不 realpath**：模型读文件时写的是它看到的路径，
 *  用 realpath 后的路径去匹配会漏掉经符号链接的写法。只在有「读了 SKILL.md」的事件时才算一次，不进热路径 */
export function skillRootsForUsage(): string[] {
  return [...new Set([...allDirs().map((d) => d.path), ...projectRoots().map((p) => path.join(p, '.claude', 'skills'))])]
}

/** 写 SKILL.md 之前的边界检查（updateMeta 与冲突处理共用，见 write.ts） */
function planSkillFile(p: string): ReturnType<typeof planWriteSkillFile> {
  const fileReal = realResolve(p)
  let isExistingFile = false
  try {
    isExistingFile = fs.statSync(fileReal).isFile()
  } catch {
    isExistingFile = false
  }
  return planWriteSkillFile({ fileReal, roots: skillWriteRoots(), isExistingFile })
}

/** **先写临时文件再改名**：这是用户自己的 SKILL.md，裸 `writeFileSync` 是「先截断再写」——
 *  中间崩了 / 断电 / 磁盘满，剩下的就是一个空的或半截的文件，而技能正文（可能几百行）没有第二份。
 *  临时名以 `.` 开头：`scanSkillDir` 跳过点开头的条目，万一连清理也失败也不会被当成一个技能显示出来。
 *  原文件的权限位要带过去（rename 覆盖的是新文件的 mode，不是旧文件的）。返回错误文案，成功是 null。 */
function replaceFile(file: string, content: string): string | null {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.eas-${process.pid}-${Date.now()}`)
  try {
    let mode: number | undefined
    try { mode = fs.statSync(file).mode & 0o777 } catch { mode = undefined }
    fs.writeFileSync(tmp, content, mode === undefined ? 'utf8' : { encoding: 'utf8', mode })
    fs.renameSync(tmp, file)
    return null
  } catch (e) {
    try { fs.unlinkSync(tmp) } catch { /* 没写出来就没有临时文件可删 */ }
    return (e as Error).message || tm('errCore.skillLib.writeFailed')
  }
}

const cfgFile = (): string => path.join(app.getPath('userData'), 'skills.json')

/** 自定义场景包持久化到独立文件——不复用 cfgFile()/skills.json，两者各自独立读写、互不影响。 */
export const scenarioPacksFile = (): string => path.join(app.getPath('userData'), 'scenarioPacks.json')

/** 「引用给AI」的远程仓库列表持久化到独立文件。 */
export const referencedRemoteFile = (): string => path.join(app.getPath('userData'), 'referencedRemoteSkills.json')

function loadConfig(): StoredConfig {
  try {
    const v = JSON.parse(fs.readFileSync(cfgFile(), 'utf8')) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as StoredConfig) : {}
  } catch {
    return {} // 没配过 / 文件坏了 —— 都当成「还没有任何自定义目录、没有分类」
  }
}

/** 只覆盖传入的字段，其余原样保留——customDirs / categories / disabled 三样共用
 *  同一份文件，改其中一样绝不能把另外两样冲掉。 */
function saveConfig(patch: Partial<StoredConfig>): void {
  const next = { ...loadConfig(), ...patch }
  try {
    fs.mkdirSync(path.dirname(cfgFile()), { recursive: true })
    fs.writeFileSync(cfgFile(), JSON.stringify(next, null, 2))
  } catch (e) {
    console.error('[skillLibrary] 配置写入失败（自定义目录这次没保存住）', e)
  }
}

function allDirs(): SkillDirEntry[] {
  const builtin = resolveBuiltinDirs(app.getPath('home'))
  const custom = loadConfig().customDirs
  return mergeDirs(builtin, Array.isArray(custom) ? custom : [])
}

/** 列出一个目录下的全部 skill + 按分类分组 + 哪些被临时禁用。这是本模块的核心读操作，
 *  见文件头为什么不需要额外的路径白名单。实际扫盘（含符号链接的坑）在 scan.ts，可单测。 */
function listSkillsIn(dirPath: unknown): SkillListResult {
  const dp = typeof dirPath === 'string' ? dirPath : ''
  if (!dp || !path.isAbsolute(dp)) {
    return { dirPath: dp, ok: false, error: tm('errCore.skillLib.needAbs'), skills: [], categories: [], disabled: [] }
  }

  const scan = scanSkillDir(dp)
  if (!scan.ok) return { dirPath: dp, ok: false, error: scan.error, ...(scan.missing ? { missing: true } : {}), skills: [], categories: [], disabled: [] }

  const cfg = loadConfig()
  const present = new Set(scan.skills.map((s) => s.path))
  const categoryMap = sanitizeCategoryAssignment(cfg.categories, present)
  // 自建分类名一起传进去 —— 空分类也要显示出来，否则新建完没有落点可拖
  const categories: SkillCategoryGroup[] = groupByCategory(
    scan.skills,
    categoryMap,
    sanitizeCategoryNames(cfg.categoryNames)
  )
  // 只回这个目录里的那部分——面板一次只显示一个目录，把整份清单发过去没意义
  const disabled = sanitizeDisabled(cfg.disabled).filter((p) => present.has(p))

  return { dirPath: dp, ok: true, skills: scan.skills, categories, disabled }
}

/** 面板 + 场景包发现层共用的全量快照：所有登记目录 + 项目 skill 目录
 *  扫出来的 skill 列表（含分类、禁用态）。从 `skillLibrary:listAll` 原地抽出来，
 *  计算内容一字不改——只是搬了个位置，好让 `scenarioPacks:*` 也能拿到同一份当前全量
 *  `SkillInfo[]`，不用再扫一遍或复制一份扫描逻辑。 */
export function buildSkillLibrarySnapshot(): SkillLibrarySnapshot {
  const cfg = loadConfig()
  const disabledSet = new Set(sanitizeDisabled(cfg.disabled))
  const dirs: SkillLibrarySnapshot['dirs'] = []
  const skills: SkillLibrarySnapshot['skills'] = []
  const seen = new Set<string>()

  const projectDirs: SkillDirEntry[] = projectRoots().map((root) => ({
    id: 'project:' + root,
    label: tm('errCore.skillLib.projectLabel', { name: path.basename(root) }),
    path: path.join(root, '.claude', 'skills'),
    builtin: false
  }))

  for (const d of [...allDirs(), ...projectDirs]) {
    const scan = scanSkillDir(d.path)
    dirs.push({
      id: d.id,
      label: d.label,
      path: d.path,
      builtin: d.builtin,
      ok: scan.ok,
      ...(scan.ok ? {} : { error: scan.error, ...(scan.missing ? { missing: true } : {}) })
    })
    if (!scan.ok) continue
    for (const s of scan.skills) {
      if (seen.has(s.path)) continue // 两个登记目录指向同一处（symlink）时不重复报
      seen.add(s.path)
      skills.push({
        path: s.path,
        name: s.name,
        description: s.description,
        dir: d.path,
        category: null, // 下面统一填，避免每个目录都 sanitize 一遍
        disabled: disabledSet.has(s.path)
      })
    }
  }
  const assignment = sanitizeCategoryAssignment(cfg.categories, seen)
  for (const s of skills) s.category = assignment[s.path] ?? null
  // 旧数据里有只靠成员存在的分类（没登记过名字），补在后面
  const names = sanitizeCategoryNames(cfg.categoryNames)
  return { dirs, skills, categoryNames: [...new Set([...names, ...Object.values(assignment)])] }
}

export function registerSkillLibraryHandlers(): void {
  guardedHandle('skillLibrary:listDirs', (): SkillDirEntry[] => allDirs())

  /** 目录选择器，纯挑路径不落盘——落盘交给 addDir，两步分开和 wiki:pickPath/wiki:init
   *  同一个模式，方便面板在「选完之后要不要再确认一次标签」上留有余地。 */
  guardedHandle('skillLibrary:pickDir', async (): Promise<string | null> => {
    const r = await dialog.showOpenDialog({
      title: t('dialogs.skillLib.pickTitle'),
      properties: ['openDirectory'],
      buttonLabel: t('dialogs.skillLib.pickBtn')
    })
    return r.canceled ? null : (r.filePaths[0] ?? null)
  })

  guardedHandle('skillLibrary:addDir', (_e, newPath: unknown, label?: unknown): SkillDirAddResult => {
    const existing = allDirs()
    const plan = planAddDir(existing, newPath, typeof label === 'string' ? label : undefined)
    if (!plan.ok) return { ok: false, error: plan.error, dirs: existing }
    const cfg = loadConfig()
    const customDirs = [...(Array.isArray(cfg.customDirs) ? cfg.customDirs : []), plan.entry]
    saveConfig({ customDirs })
    return { ok: true, dirs: mergeDirs(resolveBuiltinDirs(app.getPath('home')), customDirs) }
  })

  guardedHandle('skillLibrary:removeDir', (_e, id: unknown): SkillDirEntry[] => {
    const cfg = loadConfig()
    const customDirs = planRemoveDir(Array.isArray(cfg.customDirs) ? cfg.customDirs : [], String(id ?? ''))
    saveConfig({ customDirs })
    return mergeDirs(resolveBuiltinDirs(app.getPath('home')), customDirs)
  })

  guardedHandle('skillLibrary:list', (_e, dirPath: unknown): SkillListResult => listSkillsIn(dirPath))

  // ── 写：复制一个 skill 到另一个 skill 目录 ─────────────────────────────
  // 这是本模块**唯一会往用户 skill 目录里放新东西**的口子。边界见 write.ts 文件头。
  // 重名一律拒绝、不覆盖不改名（design 文档 §六 第 4 条）；
  // 落盘走「临时名 → 改名」，失败不留半个残缺的 skill 目录。
  guardedHandle('skillLibrary:copySkill', (_e, srcPath: unknown, destDirPath: unknown): SkillCopyResult => {
    const src = typeof srcPath === 'string' ? srcPath : ''
    const destDir = typeof destDirPath === 'string' ? destDirPath : ''
    if (!src || !destDir) return { ok: false, error: tm('errCore.skillLib.missingSrcDest') }
    if (!path.isAbsolute(src) || !path.isAbsolute(destDir)) return { ok: false, error: tm('errCore.fsGuard.absOnly') }

    const srcReal = realResolve(src)
    const destDirReal = realResolve(destDir)
    let srcHasSkillMd = false
    try {
      srcHasSkillMd = fs.statSync(srcReal).isDirectory() && fs.statSync(path.join(srcReal, 'SKILL.md')).isFile()
    } catch {
      srcHasSkillMd = false
    }
    const destExists = fs.existsSync(path.join(destDirReal, path.basename(srcReal)))
    const plan = planCopySkill({ srcReal, srcHasSkillMd, destDirReal, roots: skillWriteRoots(), destExists })
    if (!plan.ok) return { ok: false, error: plan.error, duplicate: plan.duplicate }

    // 目标目录本身可能还不存在（项目里第一次放 skill），建出来再拷
    try {
      fs.mkdirSync(destDirReal, { recursive: true })
    } catch (e) {
      return { ok: false, error: tm('errCore.skillLib.mkdirFailed', { msg: (e as Error).message }) }
    }
    const r = copySkillDir(srcReal, plan.dest)
    if (!r.ok) return { ok: false, error: r.error }
    return { ok: true, dest: plan.dest }
  })

  guardedHandle('skillLibrary:setDisabled', (_e, skillPath: unknown, want: unknown): SkillDisableResult => {
    const p = typeof skillPath === 'string' ? skillPath.trim() : ''
    if (!p || !path.isAbsolute(p)) return { ok: false, error: tm('errCore.skillLib.needSkillAbs'), disabled: [] }
    const cur = sanitizeDisabled(loadConfig().disabled)
    const next = applyDisabled(cur, p, want !== false)
    saveConfig({ disabled: next })
    return { ok: true, disabled: next }
  })

  // ── 只写 app 自己的配置：「自动发现」开关 ─────────────────────────────
  // 同样**不动硬盘上的 skill 文件、也不改 CLI 的配置**：起会话时 session.ts 读这两个字段，
  // 按会话拼进 Claude 的 `--settings`（skillOverrides）/ Codex 的 `-c skills.config`。
  // 改了只对之后新起的会话生效（参数在起进程那一刻定）。
  guardedHandle('skillLibrary:getExposure', (): SkillExposureState => sanitizeExposureConfig(loadConfig()))

  guardedHandle('skillLibrary:setExposeByDefault', (_e, want: unknown): SkillExposureState => {
    const cur = sanitizeExposureConfig(loadConfig())
    const exposeByDefault = want !== false
    // 翻转全局后，和新全局值相同的例外就不再是例外了——清掉，免得面板上一片「已单独设置」
    const exposure = Object.fromEntries(
      Object.entries(cur.exposure).filter(([, v]) => (v === 'on') !== exposeByDefault)
    ) as Record<string, Exposure>
    saveConfig({ exposeByDefault, exposure })
    return { exposeByDefault, exposure }
  })

  guardedHandle('skillLibrary:setExposure', (_e, skillPath: unknown, want: unknown): SkillExposureState => {
    const cur = sanitizeExposureConfig(loadConfig())
    const p = typeof skillPath === 'string' ? skillPath.trim() : ''
    if (!p || !path.isAbsolute(p)) return cur
    const w: Exposure | null = want === 'on' || want === 'off' ? want : null
    const exposure = applyExposure(cur, p, w)
    saveConfig({ exposure })
    return { exposeByDefault: cur.exposeByDefault, exposure }
  })

  // ── 写：编辑一个 skill 里的文件（文件树拖到画布上之后的保存路径）──────────
  // 比复制更窄：只能改**已经存在的**、位于某个 skill 子目录里的文件。
  // 为什么不走 fs:writeTextFile：那条路过 fsGuard，边界是「项目根 + 知识库根」，
  // 全局 skill 目录不在里面——保存会失败。正确做法是本模块给出自己的窄边界（见 write.ts），
  // 而不是去放宽 fsGuard（那会把所有写操作的边界一起放宽）。
  guardedHandle(
    'skillLibrary:writeFile',
    (_e, filePath: unknown, content: unknown): { ok: boolean; error?: string } => {
      const p = typeof filePath === 'string' ? filePath : ''
      if (!p || !path.isAbsolute(p)) return { ok: false, error: tm('errCore.fsGuard.absOnly') }
      if (typeof content !== 'string') return { ok: false, error: tm('errCore.skillLib.contentText') }
      const fileReal = realResolve(p)
      let isExistingFile = false
      try {
        isExistingFile = fs.statSync(fileReal).isFile()
      } catch {
        isExistingFile = false
      }
      const plan = planWriteSkillFile({ fileReal, roots: skillWriteRoots(), isExistingFile })
      if (!plan.ok) return { ok: false, error: plan.error }
      try {
        fs.writeFileSync(plan.path, content, 'utf8')
        return { ok: true }
      } catch (e) {
        return { ok: false, error: (e as Error).message || tm('errCore.skillLib.writeFailed') }
      }
    }
  )

  // ── 写：只改 frontmatter 的 name/description（技能正文查看 + 简介编辑功能）────
  // 边界和 writeFile 完全一样（同一套 planWriteSkillFile + skillWriteRoots），
  // 区别只在于不收用户传来的整份文件内容，而是读现有文件、用 Task 1 的纯函数
  // applySkillMetaEdit 只改 frontmatter 的两个字段、正文原样保留，再写回去。
  guardedHandle(
    'skillLibrary:updateMeta',
    (
      _e,
      filePath: unknown,
      edits: unknown
    ): { ok: boolean; name?: string; description?: string; error?: string } => {
      const p = typeof filePath === 'string' ? filePath : ''
      if (!p || !path.isAbsolute(p)) return { ok: false, error: tm('errCore.fsGuard.absOnly') }
      const e = edits as { name?: unknown; description?: unknown } | null
      const name = typeof e?.name === 'string' ? e.name : ''
      const description = typeof e?.description === 'string' ? e.description : ''
      if (!name.trim()) return { ok: false, error: tm('errCore.skillLib.nameRequired') }
      const plan = planSkillFile(p)
      if (!plan.ok) return { ok: false, error: plan.error }
      let raw: string
      try {
        raw = fs.readFileSync(plan.path, 'utf8')
      } catch (e2) {
        return { ok: false, error: (e2 as Error).message || tm('errCore.skillLib.writeFailed') }
      }
      const result = applySkillMetaEdit(raw, { name, description })
      if (!result.ok) return { ok: false, error: tm('errCore.skillLib.noFrontmatter') }
      const err = replaceFile(plan.path, result.content)
      return err === null ? { ok: true, name: name.trim(), description: description.trim() } : { ok: false, error: err }
    }
  )

  // ── 删除一个 skill：移到废纸篓（用量页，2026-10-29）──────────────────────
  // **唯一动硬盘上 skill 文件的删除口**，边界在 write.ts 的 planTrashSkill（登记目录的直接子目录、含 SKILL.md、非符号链接）。
  // 只移到废纸篓、**不永久删**；废纸篓不可用时 trashItem 会失败——如实报错，**不退回永久删除**。
  guardedHandle('skillLibrary:trash', async (_e, skillPath: unknown): Promise<{ ok: boolean; error?: string }> => {
    const raw = typeof skillPath === 'string' ? skillPath : ''
    if (!raw || !path.isAbsolute(raw)) return { ok: false, error: tm('errCore.skillLib.badPath') }
    // 先规整（去尾斜杠、折叠 ..）再做所有检查：lstat 对「链接/」会跟随链接，必须看规整后的叶子本身
    const p = path.resolve(raw)
    const real = realResolve(p)
    let isSymlink = false, isDir = false, hasSkillMd = false
    try {
      isSymlink = fs.lstatSync(p).isSymbolicLink()
      isDir = fs.statSync(real).isDirectory()
      hasSkillMd = fs.statSync(path.join(real, 'SKILL.md')).isFile()
    } catch {
      /* 缺的事实保持 false，planTrashSkill 会据此拒绝 */
    }
    const plan = planTrashSkill({ skillPath: p, skillReal: real, roots: skillWriteRoots(), isSymlink, isDir, hasSkillMd })
    if (!plan.ok) return { ok: false, error: plan.error }
    try {
      await shell.trashItem(plan.path)
    } catch (e) {
      return { ok: false, error: tm('errCore.skillLib.trashFailed', { reason: (e as Error).message || '' }) }
    }
    // 配置里围绕它的残留一起清（用量计数留着，不动）
    const cfg = loadConfig()
    saveConfig(dropSkillResidue(cfg, p))
    return { ok: true }
  })

  // ── 读全景（用量、场景、冲突都要看全量，含项目 skill 目录）──────────────
  // 只读，不写任何东西。计算逻辑见上面的 buildSkillLibrarySnapshot()。
  guardedHandle('skillLibrary:listAll', (): SkillLibrarySnapshot => buildSkillLibrarySnapshot())

  // ── 场景发现层：按场景浏览 skill（Task 1/2 已测过的纯函数，这里只是 IPC 包装）──
  // 不重新实现任何校验/扫描逻辑：全量 SkillInfo[] 复用上面同一份 buildSkillLibrarySnapshot()，
  // 自定义场景包落盘到独立文件 scenarioPacksFile()（不复用 skills.json）。
  guardedHandle('scenarioPacks:listDefault', (): ScenarioPack[] => {
    return scenarioDefaultPacks(buildSkillLibrarySnapshot().skills)
  })

  guardedHandle('scenarioPacks:listCustom', (): ScenarioPack[] => {
    return readCustomPacks(scenarioPacksFile())
  })

  guardedHandle(
    'scenarioPacks:create',
    (_e, raw: unknown): { ok: true; pack: ScenarioPack } | { ok: false; error: string } => {
      const validPaths = new Set(buildSkillLibrarySnapshot().skills.map((s) => s.path))
      return handleCreateCustomPack(raw, validPaths, scenarioPacksFile())
    }
  )

  // 删自定义包。只认字符串 id，不是字符串就当没这个包、原样回当前列表
  // （界面上那张卡可能已经被另一个窗口删了，这时报错没意义，给一份当前列表才有用）。
  // 默认包删不掉：它们不在这个文件里，id 对不上，filter 什么都不动。
  guardedHandle('scenarioPacks:delete', (_e, id: unknown): ScenarioPack[] => {
    const file = scenarioPacksFile()
    if (typeof id !== 'string') return readCustomPacks(file)
    return handleDeleteCustomPack(id, file)
  })

  guardedHandle('scenarioPacks:listReferencedRemote', (): string[] => readReferencedRemote(referencedRemoteFile()))

  guardedHandle('scenarioPacks:toggleReferencedRemote', (_e, repo: unknown): string[] => {
    if (typeof repo !== 'string' || !repo) return readReferencedRemote(referencedRemoteFile())
    return toggleReferencedRemote(referencedRemoteFile(), repo)
  })

  // ── 手动分类 ──────────────────────────────────────────────────────────
  // 只写 app 自己的配置，**不写进用户的 skill 目录**，也不影响任何 CLI 怎么加载它们。
  /** 面板里手动建一个分类（可以是空的，先建好再往里拖）。 */
  guardedHandle('skillLibrary:addCategoryName', (_e, name: unknown): SkillCategorizeResult => {
    if (typeof name !== 'string') return { ok: false, error: tm('errCore.skillLib.catNameString') }
    const n = name.trim()
    if (!n) return { ok: false, error: tm('errCore.skillLib.catNameEmpty') }
    if (n.length > CATEGORY_NAME_MAX) return { ok: false, error: tm('errCore.skillLib.catNameTooLong', { max: CATEGORY_NAME_MAX }) }
    if (n === UNCATEGORIZED) return { ok: false, error: tm('errCore.skillLib.catReserved', { name: UNCATEGORIZED }) }
    const cur = sanitizeCategoryNames(loadConfig().categoryNames)
    if (cur.includes(n)) return { ok: false, error: tm('errCore.skillLib.catExists') }
    saveConfig({ categoryNames: [...cur, n] })
    return { ok: true, applied: 1 }
  })

  /** 删一个分类。**里面的 skill 不删**，只是回到自动分组 —— 分类是视图上的标记，删标记不该牵连被标记的东西。 */
  guardedHandle('skillLibrary:removeCategoryName', (_e, name: unknown): SkillCategorizeResult => {
    if (typeof name !== 'string' || !name.trim()) return { ok: false, error: tm('errCore.skillLib.catNameNonEmpty') }
    const n = name.trim()
    const cfg = loadConfig()
    const all = Object.entries(cfg.categories ?? {})
    const kept = all.filter(([, c]) => c !== n)
    saveConfig({ categoryNames: sanitizeCategoryNames(cfg.categoryNames).filter((x) => x !== n), categories: Object.fromEntries(kept) })
    return { ok: true, applied: all.length - kept.length }
  })

  guardedHandle('skillLibrary:renameCategory', (_e, from: unknown, to: unknown): SkillCategorizeResult => {
    const cfg = loadConfig()
    const r = renameCategory({ names: sanitizeCategoryNames(cfg.categoryNames), categories: cfg.categories ?? {} }, from, to)
    if (!r.ok) return { ok: false, error: tm(`errCore.skillLib.${r.error}`, { max: CATEGORY_NAME_MAX, name: UNCATEGORIZED }) }
    saveConfig({ categoryNames: r.names, categories: r.categories })
    return { ok: true, applied: r.moved }
  })

  /** 把一个或几个 skill 放进某个分类；`category` 传 null / 空串 = 从分类里拿出来 */
  guardedHandle('skillLibrary:assignCategory', (_e, skillPaths: unknown, category: unknown): SkillCategorizeResult => {
    const paths = (Array.isArray(skillPaths) ? skillPaths : [skillPaths]).filter((p): p is string => typeof p === 'string' && path.isAbsolute(p))
    if (!paths.length) return { ok: false, error: tm('errCore.skillLib.skillPathString') }
    const cfg = loadConfig()
    const cats = { ...(cfg.categories ?? {}) }
    const raw = typeof category === 'string' ? category.trim() : ''
    if (!raw || raw === UNCATEGORIZED) {
      for (const p of paths) delete cats[p]
      saveConfig({ categories: cats })
      return { ok: true, applied: paths.length }
    }
    if (raw.length > CATEGORY_NAME_MAX) return { ok: false, error: tm('errCore.skillLib.catNameTooLong', { max: CATEGORY_NAME_MAX }) }
    for (const p of paths) cats[p] = raw
    // 顺手登记分类名：旧数据里有只靠成员存在的分类，最后一个成员被拿走后它不该凭空消失
    const names = sanitizeCategoryNames(cfg.categoryNames)
    saveConfig({ categories: cats, categoryNames: names.includes(raw) ? names : [...names, raw] })
    return { ok: true, applied: paths.length }
  })

  // ── 地图上的位置：自动归类不对时用户自己改 ──────────────────────────────
  guardedHandle('skillLibrary:getDomains', (): Record<string, string> => sanitizeDomains(loadConfig().domains))
  guardedHandle('skillLibrary:setDomain', (_e, skillPath: unknown, subdomainId: unknown): Record<string, string> => {
    const next = sanitizeDomains(loadConfig().domains)
    if (typeof skillPath !== 'string' || !path.isAbsolute(skillPath)) return next
    if (isSubdomainId(subdomainId)) next[skillPath] = subdomainId
    else delete next[skillPath]
    saveConfig({ domains: next })
    return next
  })

  registerSkillConflictHandlers({
    file: () => path.join(app.getPath('userData'), 'skillConflicts.json'),
    home: () => app.getPath('home'),
    ownSkills: () => buildSkillLibrarySnapshot().skills,
    io: {
      read: (p) => {
        try { return fs.readFileSync(path.join(p, 'SKILL.md'), 'utf8') } catch { return null }
      },
      write: (p, content) => {
        const plan = planSkillFile(path.join(p, 'SKILL.md'))
        return plan.ok ? replaceFile(plan.path, content) : plan.error
      }
    },
    exposure: () => sanitizeExposureConfig(loadConfig()),
    setExposure: (p, want) => {
      const cur = sanitizeExposureConfig(loadConfig())
      const exposure = applyExposure(cur, p, want)
      saveConfig({ exposure })
      return { exposeByDefault: cur.exposeByDefault, exposure }
    }
  })
}

const sanitizeDomains = (raw: unknown): Record<string, string> =>
  raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (Object.fromEntries(Object.entries(raw).filter(([k, v]) => path.isAbsolute(k) && isSubdomainId(v))) as Record<string, string>)
    : {}
