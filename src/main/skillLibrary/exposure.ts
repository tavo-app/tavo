// skill「自动发现」开关：哪些 skill 的 name + description 不进模型上下文。
//
// 关掉的 skill 模型自己看不到，只有用户在输入框 `/` 菜单里点名时才生效
// （那条路插入的是 SKILL.md 的路径，模型直接读文件，不依赖 CLI 的 skill 注册）。
// 设计与两家 CLI 的探针结果：docs/superpowers/specs/2026-09-30-skill-exposure-toggle-design.md
//
// 落法（只作用于 Eas-Term 起的 AI 对话会话，**不写用户的 skill 文件与 CLI 配置**）：
//   · Claude：`--settings` 里的 `skillOverrides[名字] = "user-invocable-only"`（**按名字**）
//   · Codex：`-c skills.config=[{path=<SKILL.md>,enabled=false}]`（**按路径**）
//
// **不 import electron**：home / codexHome / userData 由调用方传进来，node --test 直接跑。
import fs from 'fs'
import path from 'path'

import { scanSkillDir } from './scan.ts'
import {
  EXPOSURE_EXEMPT,
  isSkillExposed,
  type Exposure,
  type ExposureConfig
} from '../../shared/skillExposure.ts'

export type { Exposure, ExposureConfig } from '../../shared/skillExposure.ts'

export function sanitizeExposureConfig(raw: unknown): ExposureConfig {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const exposure: Record<string, Exposure> = {}
  const m = o.exposure
  if (m && typeof m === 'object' && !Array.isArray(m)) {
    for (const [k, v] of Object.entries(m as Record<string, unknown>)) {
      if (path.isAbsolute(k) && (v === 'on' || v === 'off')) exposure[k] = v
    }
  }
  return { exposeByDefault: o.exposeByDefault !== false, exposure }
}

/** 改单个 skill 的设置：`null` = 复位成跟随全局。与全局相同的值也按「复位」处理，
 *  免得全局翻转之后留下一堆看起来是例外、其实和全局一致的旧条目。 */
export function applyExposure(
  cfg: ExposureConfig,
  skillPath: string,
  want: Exposure | null
): Record<string, Exposure> {
  const next = { ...cfg.exposure }
  const followsGlobal = want === null || (want === 'on') === cfg.exposeByDefault
  if (followsGlobal) delete next[skillPath]
  else next[skillPath] = want
  return next
}

export interface ScannedDir {
  skills: { path: string; name: string }[]
}

const trimSep = (p: string): string => p.replace(/[/\\]+$/, '')
const dirNameOf = (p: string): string => path.basename(trimSep(p))

/** Claude：被隐藏 skill 的名字。frontmatter 名与目录名不一致时两个都给 ——
 *  `skillOverrides` 按名字认，而我们没法确定 CLI 取的是哪一个；多出来的键指不到 skill 就不生效。
 *
 *  `onlyPaths` 给了才启用「范围限定」（白名单语义，见 `HiddenSkillsInput.onlySkillPaths`）：
 *  全局关掉 / 不在范围里，两条理由任一成立就隐藏；豁免技能（`EXPOSURE_EXEMPT`）两条理由都不管，
 *  永不隐藏——`isSkillExposed` 内部的路径豁免只挡得住「全局关掉」这一条，挡不住「不在范围里」，
 *  所以下面按名字的豁免检查必须留在两条理由都判完之后，不能被精简掉。 */
export function hiddenClaudeNames(cfg: ExposureConfig, dirs: ScannedDir[], onlyPaths?: Set<string>): string[] {
  const out = new Set<string>()
  /** 可见技能占住的名字，**最后要从 out 里减掉**。
   *  Claude 的 `skillOverrides` 是**按名字**生效的：同一个名字既属于一个该藏的技能、又属于一个可见的技能时，
   *  按名字去藏会把**可见那个一起藏掉**。典型就是「fork 一个全局技能改成项目版」——
   *  `<项目>/.claude/skills/<名>` 和 `~/.claude/skills/<名>` 撞名，范围限定里只选了项目那个，
   *  结果连它一起被藏，限定等于白选，而且界面上一句提示都没有。
   *  2026-11-13 发 0.4.149 的分发前审查实跑这个函数抓到（`exposure.test.ts` 钉着）。 */
  const visible = new Set<string>()
  for (const d of dirs) {
    for (const s of d.skills) {
      const dn = dirNameOf(s.path)
      const globallyOff = !isSkillExposed(cfg, s.path)
      const outOfScope = onlyPaths !== undefined && !onlyPaths.has(s.path)
      // 两条理由都不成立（都可见），或者命中名字豁免（`EXPOSURE_EXEMPT` 两条理由都不管）——
      // 这个名字归「可见」那一侧。豁免检查仍然在两条理由都判完之后，位置没动。
      if ((!globallyOff && !outOfScope) || EXPOSURE_EXEMPT.has(s.name)) {
        visible.add(dn)
        if (s.name) visible.add(s.name)
        continue
      }
      out.add(dn)
      if (s.name) out.add(s.name)
    }
  }
  for (const n of visible) out.delete(n)
  return [...out].sort()
}

/** Codex：被隐藏 skill 的 SKILL.md 路径（`skills.config` 的 path 选择器认它）。
 *  realpath 与原路径不同时（软链）两个都给，理由同上。`onlyPaths` 语义与 `hiddenClaudeNames` 一致
 *  （第三个参数是 `real`，已有调用方按位置传参，所以 `onlyPaths` 排在第四个，不挪 `real` 的位置）。
 *  按名字的豁免检查原先这里没有——`isSkillExposed` 的路径豁免单独一条理由时够用，但「不在范围里」
 *  这条新理由不走 `isSkillExposed`，补这一行才能让豁免对新理由也生效，道理同上。 */
export function hiddenCodexPaths(
  cfg: ExposureConfig,
  dirs: ScannedDir[],
  real: (p: string) => string = (p) => p,
  onlyPaths?: Set<string>
): string[] {
  const out = new Set<string>()
  for (const d of dirs) {
    for (const s of d.skills) {
      const globallyOff = !isSkillExposed(cfg, s.path)
      const outOfScope = onlyPaths !== undefined && !onlyPaths.has(s.path)
      if (!globallyOff && !outOfScope) continue
      if (EXPOSURE_EXEMPT.has(s.name)) continue
      const md = path.join(trimSep(s.path), 'SKILL.md')
      out.add(md)
      const r = real(md)
      if (r) out.add(r)
    }
  }
  return [...out].sort()
}

// ── 下面碰磁盘：起会话时同步调用（agentChat:start 是同步 handler，不许 await）────────

export function readExposureConfig(userData: string): ExposureConfig {
  try {
    return sanitizeExposureConfig(JSON.parse(fs.readFileSync(path.join(userData, 'skills.json'), 'utf8')))
  } catch {
    return sanitizeExposureConfig({})
  }
}

function scanMany(dirs: string[]): ScannedDir[] {
  const out: ScannedDir[] = []
  for (const d of [...new Set(dirs)]) {
    const r = scanSkillDir(d)
    if (r.ok) out.push({ skills: r.skills })
  }
  return out
}

function safeReal(p: string): string {
  try {
    return fs.realpathSync(p)
  } catch {
    return ''
  }
}

function degradeIfEmptyOverlap(
  onlyPaths: Set<string> | undefined,
  dirs: ScannedDir[],
  cliLabel: string
): Set<string> | undefined {
  if (onlyPaths === undefined || onlyPaths.size === 0) return onlyPaths
  const scannedPaths = dirs.flatMap((d) => d.skills.map((s) => s.path))
  if (scannedPaths.length === 0) return onlyPaths
  if (scannedPaths.some((p) => onlyPaths.has(p))) return onlyPaths
  console.error(`[skillLibrary] 场景包范围限定和 ${cliLabel} 的技能扫描结果没有任何交集，本次会话不限定范围`)
  return undefined
}

export interface HiddenSkillsInput {
  cli: string
  userData: string
  home: string
  codexHome?: string
  cwd: string
  /** 项目根（worktree 里的 cwd 剥回去之后）；与 cwd 相同时不重复扫 */
  root: string
  /** 只给了这个才启用「范围限定」（白名单语义）：给的是允许可见的技能绝对路径集合。
   *  不给 = 今天的行为（纯黑名单，默认全开）。 */
  onlySkillPaths?: string[]
}

/** 这次会话要隐藏哪些 skill。全开（没有任何 skill 被关）且没给范围限定时返回空数组 ——
 *  调用方据此不拼任何参数。只扫 CLI 自己会加载的目录：`~/.claude/design-skills` 这类面板里登记、
 *  但 CLI 不扫的目录本来就不在模型清单里，不用管。插件 skill 不在这里（键格式未实测，见设计稿「已知限制」）。 */
export function hiddenSkillsFor(i: HiddenSkillsInput): { claudeNames: string[]; codexPaths: string[] } {
  const cfg = readExposureConfig(i.userData)
  const anyOff = !cfg.exposeByDefault || Object.values(cfg.exposure).includes('off')
  // `onlySkillPaths` undefined → scoped=false，下面这行退化成改动前的 `if (!anyOff) return ...`，
  // 行为不变；给了（即使是空数组）才需要继续往下走，否则范围限定在「全局全开」时会被这里短路掉。
  const scoped = i.onlySkillPaths !== undefined
  if (!anyOff && !scoped) return { claudeNames: [], codexPaths: [] }
  let onlyPaths = i.onlySkillPaths === undefined ? undefined : new Set(i.onlySkillPaths)
  if (i.cli === 'claude') {
    const dirs = [
      path.join(i.home, '.claude', 'skills'),
      path.join(i.root, '.claude', 'skills'),
      path.join(i.cwd, '.claude', 'skills')
    ]
    const scanned = scanMany(dirs)
    onlyPaths = degradeIfEmptyOverlap(onlyPaths, scanned, 'Claude')
    return { claudeNames: hiddenClaudeNames(cfg, scanned, onlyPaths), codexPaths: [] }
  }
  if (i.cli === 'codex') {
    const dirs = [
      path.join(i.codexHome || path.join(i.home, '.codex'), 'skills'),
      path.join(i.home, '.agents', 'skills'),
      path.join(i.root, '.agents', 'skills'),
      path.join(i.cwd, '.agents', 'skills')
    ]
    const scanned = scanMany(dirs)
    onlyPaths = degradeIfEmptyOverlap(onlyPaths, scanned, 'Codex')
    return { claudeNames: [], codexPaths: hiddenCodexPaths(cfg, scanned, safeReal, onlyPaths) }
  }
  return { claudeNames: [], codexPaths: [] }
}
