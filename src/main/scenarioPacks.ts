// 自定义场景包的校验与文件存储。纯 IO + 校验，零 electron/React 依赖，能被 `node --test` 直接跑。
//
// 同 category.ts 一样分读写两端，两套策略：
// - 读取端（readCustomPacks）：处理已落盘、用户手改得到的数据 —— 文件不存在 / 不是 JSON /
//   不是数组一律返回 []，**数组里逐条校验形状，丢坏的留好的**（isWellFormedPack）。
//   放过一条畸形记录的后果不是「面板少一张卡」，是渲染层在 `pack.skillPaths.length` 上炸、
//   异常冒到应用根 ErrorBoundary，整个 app 白屏。
// - 写入端（validateCustomPack）：处理 agent / 用户正在提交的请求，**一条不合格拒绝整批**，
//   错了就该打回去让改，不静默修正。

import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { ScenarioPack } from '../shared/scenarioTaxonomy.ts'
import { tm } from '../shared/i18n/current.ts'

export const CUSTOM_PACK_NAME_MAX = 40

export type ValidateCustomPackResult =
  | { ok: true; pack: ScenarioPack }
  | { ok: false; error: string }

/**
 * 校验用户提交的自定义场景包。**任何一个字段不合格 → 拒绝整体**。
 *
 * 规则：
 * - 输入必须是对象，包含 `name: string` 和 `skillPaths: string[]`
 * - `name` 修剪后必须非空、不超过 CUSTOM_PACK_NAME_MAX、不含换行符
 * - `skillPaths` 必须是非空数组，每个路径必须在 `validSkillPaths` 里
 * - `desc` 和 `icon` 可选；缺失时用默认值
 *
 * 成功时返回组装好的 ScenarioPack（自动生成 `id: 'custom-' + UUID`、设 `source: 'custom'`）。
 */
export function validateCustomPack(raw: unknown, validSkillPaths: Set<string>): ValidateCustomPackResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: tm('errCore.scenarioPacks.notObject') }
  }

  const { name, skillPaths, desc, icon } = raw as {
    name?: unknown
    skillPaths?: unknown
    desc?: unknown
    icon?: unknown
  }

  // 校验 name
  if (typeof name !== 'string') {
    return { ok: false, error: tm('errCore.scenarioPacks.missingName') }
  }
  const trimmedName = name.trim()
  if (!trimmedName) {
    return { ok: false, error: tm('errCore.scenarioPacks.nameEmpty') }
  }
  if (trimmedName.length > CUSTOM_PACK_NAME_MAX) {
    return { ok: false, error: tm('errCore.scenarioPacks.nameTooLong', { max: CUSTOM_PACK_NAME_MAX }) }
  }
  if (/[\r\n\t]/.test(trimmedName)) {
    return { ok: false, error: tm('errCore.scenarioPacks.nameControlChars') }
  }

  // 校验 skillPaths
  if (!Array.isArray(skillPaths)) {
    return { ok: false, error: tm('errCore.scenarioPacks.pathsNotArray') }
  }
  if (skillPaths.length === 0) {
    return { ok: false, error: tm('errCore.scenarioPacks.pathsEmpty') }
  }
  for (const skillPath of skillPaths) {
    if (typeof skillPath !== 'string') {
      return { ok: false, error: tm('errCore.scenarioPacks.pathsNonString') }
    }
    if (!validSkillPaths.has(skillPath)) {
      return { ok: false, error: tm('errCore.scenarioPacks.pathNotFound', { path: skillPath }) }
    }
  }

  // 组装返回值
  const pack: ScenarioPack = {
    id: 'custom-' + randomUUID(),
    source: 'custom',
    icon: typeof icon === 'string' ? icon : 'cube',
    name: trimmedName,
    // 没填简介时存**词典键名本身**，不在这里用 tm() 解析成字面值：渲染层
    // （skillLibrary/SkillSceneTab.tsx）显示 pack.desc 走的是
    // `t(pack.desc as I18nKey)`——这条路径是「用户原文直接显示，查不到词典键就原样回显」，
    // 默认场景包的 name/desc 字段也是同一套存键名、渲染时现查的约定（scenarioTaxonomy.ts）。
    // 建包这一刻就用 tm() 解析成字符串再落盘，查到的是「建包那一刻界面语言」的字面值，
    // 日后切换界面语言也不会跟着变——这正是这次任务要修的那类 bug 的一个变种。
    desc: typeof desc === 'string' && desc.trim() ? desc.trim() : 'errCore.scenarioPacks.defaultDesc',
    skillPaths
  }

  return { ok: true, pack }
}

/**
 * 一条已落盘的记录是不是形状完整的 `ScenarioPack`。读取端用，**逐条判**。
 *
 * 不是吹毛求疵：这个文件在 `<userData>/scenarioPacks.json`，用户手改得到；少了
 * `skillPaths` 那一条会一路流到渲染层，在 `pack.skillPaths.length` 上炸，而那个异常
 * 冒到应用根上的 ErrorBoundary ——**整个 app 白屏，不只是技能面板**。
 */
function isWellFormedPack(raw: unknown): raw is ScenarioPack {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  const { id, name, desc, icon, source, skillPaths } = raw as Record<string, unknown>
  if (typeof id !== 'string' || typeof name !== 'string' || typeof desc !== 'string') return false
  if (typeof icon !== 'string' || source !== 'custom') return false
  if (!Array.isArray(skillPaths) || skillPaths.some((p) => typeof p !== 'string')) return false
  return true
}

/**
 * 从文件读取自定义场景包列表。文件不存在或内容不是合法 JSON 时返回 `[]`，不抛错。
 *
 * **逐条校验、丢坏的留好的**（照 category.ts 读取端那套降级策略）：手改坏一条不该让
 * 其余几十条跟着消失，更不该把畸形记录放过去让渲染层崩掉整个应用。
 */
export function readCustomPacks(file: string): ScenarioPack[] {
  return readCustomPacksState(file).packs
}

/**
 * 同上，但**把「文件在那儿却读不出来」和「本来就没有这个文件」分开**。
 *
 * 为什么要分：`handleCreateCustomPack` 是「读现有 → 追加 → 整份写回」。读出 `[]` 的原因如果是
 * 文件半截 / 被手改坏 / 一次 EACCES，那整份写回就等于**把用户以前存的场景包全删了**，而且是静默的。
 * 「没有这个文件」才是真的空列表，写回安全。2026-11-13 发 0.4.149 的分发前审查抓到。
 */
export function readCustomPacksState(file: string): { packs: ScenarioPack[]; degraded: boolean } {
  try {
    if (!fs.existsSync(file)) return { packs: [], degraded: false }
    const content = fs.readFileSync(file, 'utf8')
    const parsed = JSON.parse(content)
    if (!Array.isArray(parsed)) return { packs: [], degraded: true }
    const packs = parsed.filter(isWellFormedPack)
    // 逐条丢坏的留好的（原有策略）；但「一条都没留下而原文件里本来有内容」也算读坏了
    return { packs, degraded: packs.length === 0 && parsed.length > 0 }
  } catch {
    return { packs: [], degraded: true }
  }
}

/**
 * 写入自定义场景包列表到文件。创建父目录如有必要。
 */
export function writeCustomPacks(file: string, packs: ScenarioPack[]): void {
  const dir = path.dirname(file)
  if (dir && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
  fs.writeFileSync(file, JSON.stringify(packs, null, 2), 'utf8')
}

/**
 * 组合函数：校验输入 → 失败则返回，成功则读现有列表 → 追加新包 → 写回文件。
 *
 * 校验失败时不碰文件。**写入不是原子的**：整份读-改-写、一次 `writeFileSync`，
 * 并发写后写覆盖先写 —— 和 `<userData>/skills.json` 同一风险等级，是计划里
 * 明确接受的已知限制（Global Constraints），不加文件锁也不加版本号。
 */
export function handleCreateCustomPack(
  raw: unknown,
  validSkillPaths: Set<string>,
  file: string
): ValidateCustomPackResult {
  const validation = validateCustomPack(raw, validSkillPaths)
  if (!validation.ok) {
    return validation
  }

  // **读坏了就不写**：整份读-改-写的前提是读到的那份是完整的。读不出来时写回去等于静默删掉用户以前存的包。
  const { packs, degraded } = readCustomPacksState(file)
  if (degraded) return { ok: false, error: tm('errCore.scenarioPacks.unreadable') }
  packs.push(validation.pack)
  writeCustomPacks(file, packs)

  return validation
}

/**
 * 按 id 删掉一个自定义场景包，返回删完之后的完整列表。
 *
 * id 不存在时不报错、什么都不写 —— 界面上那张卡可能已经被另一个窗口删掉了，
 * 这时候弹错误没有意义，重新拿一份当前列表才是用户要的。
 * 写入同样不是原子的（见 `handleCreateCustomPack`）。
 */
export function handleDeleteCustomPack(id: string, file: string): ScenarioPack[] {
  // 删除这条天然安全：读坏时 remaining.length === existing.length，下面那个 if 不成立、什么都不写
  const existing = readCustomPacks(file)
  const remaining = existing.filter((p) => p.id !== id)
  if (remaining.length !== existing.length) {
    writeCustomPacks(file, remaining)
  }
  return remaining
}

/**
 * 起会话时按 `scenarioPackId` 在默认包与自定义包里找一个，取它的 `skillPaths`。
 *
 * 纯函数、不碰 fs/electron —— 调用方（`session.ts`）自己拿到 `defaults`/`customs` 两个数组
 * 传进来。找不到（比如用户后来删了这个自定义包，或 id 本身就是垃圾）返回 `undefined`，
 * 等价于「没选包」：调用方据此不设 `onlySkillPaths`，不报错、不让会话起不来。
 */
export function resolvePackSkillPaths(
  packId: string,
  defaults: ScenarioPack[],
  customs: ScenarioPack[]
): string[] | undefined {
  const pack = defaults.find((p) => p.id === packId) ?? customs.find((p) => p.id === packId)
  return pack?.skillPaths
}

/**
 * 从文件读取「引用给AI」的远程仓库列表。文件不存在或内容不是合法 JSON 时返回 `[]`，不抛错。
 *
 * 照 readCustomPacks 的降级策略：**逐条校验、丢坏的留好的**。
 * 数组内非字符串元素直接过滤掉。
 */
export function readReferencedRemote(file: string): string[] {
  try {
    if (!fs.existsSync(file)) {
      return []
    }
    const content = fs.readFileSync(file, 'utf8')
    const parsed = JSON.parse(content)
    if (!Array.isArray(parsed)) {
      return []
    }
    // 逐条过滤非字符串元素
    return parsed.filter((x): x is string => typeof x === 'string')
  } catch {
    return []
  }
}

/**
 * 写入「引用给AI」的远程仓库列表到文件。创建父目录如有必要。
 */
export function writeReferencedRemote(file: string, repos: string[]): void {
  const dir = path.dirname(file)
  if (dir && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
  fs.writeFileSync(file, JSON.stringify(repos, null, 2), 'utf8')
}

/**
 * 切换一个仓库的"引用"状态：不在列表里就加进去，在的话就移出。
 * 返回操作完后的完整列表。
 */
export function toggleReferencedRemote(file: string, repo: string): string[] {
  const existing = readReferencedRemote(file)
  const index = existing.indexOf(repo)
  if (index >= 0) {
    // 在列表里，移出
    existing.splice(index, 1)
  } else {
    // 不在列表里，加入
    existing.push(repo)
  }
  writeReferencedRemote(file, existing)
  return existing
}
