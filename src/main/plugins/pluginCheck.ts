// plugin_check 的纯函数部分（零 electron）：草稿目录 → 「能不能装、哪里不行」的报告。**只读**，不写任何东西、不起插件进程。
//
// 谁调：mcpBridge 的主进程分支（工具 plugin_check，AI 写完草稿后自查）。目录必须在已登记项目内、名字不能撞已有插件这两件事
// 靠调用方传入（ctx.takenNames / 调用方先过 guardDir），这里只管内容。
// 自建插件只自用、不发市场：所以这里不查打包 / 上架 / 市场字段，只查「装得上、跑得起来、不会悄悄失效」。
// 规则来源：设计稿 docs/plans/2026-11-03-builtin-plugin-author-design.md 第 13 节。
import fs from 'node:fs'
import path from 'node:path'
import { parseManifest } from './pluginManifest.ts'
import { auditDraftFiles, auditDraftPayment, auditGuides, type DraftFile } from './pluginAudit.ts'

/** 用户自建插件的名字必须带这个前缀：以后随包 / 市场出同名插件时不会撞，列表里也一眼能认出是自己的 */
export const AUTHORED_PREFIX = 'my-'

export interface CheckCtx {
  /** 已有的插件名（随包 + 已装），小写 */
  takenNames: ReadonlySet<string>
}
export interface CheckReport {
  ok: boolean
  /** 清单里的 name（读不出来就是目录名） */
  name: string
  errors: string[]
  warnings: string[]
  files: DraftFile[]
}

export function checkDraft(dir: string, ctx: CheckCtx): CheckReport {
  const name = path.basename(dir)
  const out: CheckReport = { ok: false, name, errors: [], warnings: [], files: [] }

  // 1. 文件规则（不跟随链接）——目录都不对就不用往下了
  const fileAudit = auditDraftFiles(dir)
  out.files = fileAudit.files
  out.errors.push(...fileAudit.errors)
  out.warnings.push(...fileAudit.warnings)
  let raw: unknown
  try { raw = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8')) }
  catch { if (!fileAudit.errors.some((e) => /plugin\.json/.test(e))) out.errors.push('plugin.json 读不了或不是合法 JSON'); return out }

  // 2. 清单解析（宿主真正用的那个解析器：name = 目录名、mcp、面板入口、权限字段……）
  const parsed = parseManifest(raw, dir, { builtin: false })
  if (!parsed.ok) { out.errors.push(...parsed.errors); return out }
  out.warnings.push(...parsed.warnings)
  const info = parsed.info
  out.name = typeof (raw as { name?: unknown }).name === 'string' ? (raw as { name: string }).name : name

  // 3. 自建插件的命名空间 + 不撞名
  if (!out.name.startsWith(AUTHORED_PREFIX)) out.errors.push(`自建插件的名字要以 ${AUTHORED_PREFIX} 开头（现在是 ${out.name}），目录名也一起改`)
  if (ctx.takenNames.has(out.name)) out.errors.push(`已有一个叫 ${out.name} 的插件（随包或已安装的），换个名字`)

  // 4. 面板入口文件在不在（ui:// 走插件进程取，不查）
  const have = new Set(fileAudit.files.map((f) => f.path))
  for (const p of info.panels ?? []) {
    const entry = p.entry
    if (!entry || entry.startsWith('ui://')) continue
    const rel = path.posix.normalize(entry.replace(/\\/g, '/'))
    if (!have.has(rel)) out.errors.push(`面板「${p.id}」的入口 ${entry} 在草稿里找不到`)
  }

  // 5. 支付硬检查（自建不认豁免）+ 指引
  const pay = auditDraftPayment(dir, raw)
  if (!pay.ok) out.errors.push(...pay.findings.map((f) => `支付检查 ${f.rule}：${f.message}`))
  const guides = auditGuides(dir, raw)
  out.errors.push(...guides.errors)
  out.warnings.push(...guides.warnings)

  out.ok = out.errors.length === 0
  return out
}
