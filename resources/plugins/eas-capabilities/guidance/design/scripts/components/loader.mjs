// 加载组件预设：随包索引 + 项目预设包（design-system/presets/*.json）合并成一份。
// 项目预设包的库键是 user:<名字>，不会和随包的库键冲突；校验没通过的包：被选中就报错（退出码 2），没被选中只警告。
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { INDEX_SCHEMA, THRESHOLDS } from './vocab.mjs'
import { missingTraits, validateIndex, validatePack } from './validate.mjs'

export const BUNDLED_INDEX_FILE = fileURLToPath(new URL('../../references/component-presets.json', import.meta.url))

/** 带退出码的错误：exit 2 = 输入有问题，3 = 找不到 / 读不了随包索引 */
export class PresetError extends Error {
  constructor(message, { code = 'PRESET', exit = 2, details = [] } = {}) { super(message); this.code = code; this.exit = exit; this.details = details }
}

export const sha256Of = (buf) => crypto.createHash('sha256').update(buf).digest('hex')

export function loadBundledIndex(file = BUNDLED_INDEX_FILE) {
  if (!fs.existsSync(file)) throw new PresetError(`找不到随包的组件预设索引：${file}`, { code: 'NO_INDEX', exit: 3 })
  let index
  try { index = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) { throw new PresetError(`组件预设索引不是合法的 JSON：${e.message}`, { code: 'BAD_INDEX', exit: 3 }) }
  if (index?.schema !== INDEX_SCHEMA) throw new PresetError(`组件预设索引的 schema 是 ${JSON.stringify(index?.schema)}，本版本只认 ${INDEX_SCHEMA}`, { code: 'BAD_SCHEMA', exit: 3 })
  const v = validateIndex(index)
  if (v.errors.length) throw new PresetError('随包的组件预设索引没通过校验', { code: 'BAD_INDEX', exit: 3, details: v.errors })
  return index
}

/** 扫描 <presetsDir>/*.json，按文件名排序；只读并解析，不校验内容 */
export function discoverPacks(presetsDir) {
  if (!presetsDir || !fs.existsSync(presetsDir)) return []
  return fs.readdirSync(presetsDir).filter((f) => f.endsWith('.json')).sort().map((file) => {
    const full = path.join(presetsDir, file)
    const name = file.slice(0, -'.json'.length)
    const rec = { name, file: `presets/${file}`, full, lib: `user:${name}`, sha256: null, raw: null, errors: [] }
    if (fs.statSync(full).size > THRESHOLDS.maxPackBytes) { rec.errors.push(`文件超过 ${THRESHOLDS.maxPackBytes / 1024} KB`); return rec }
    const buf = fs.readFileSync(full)
    rec.sha256 = sha256Of(buf)
    try { rec.raw = JSON.parse(buf.toString('utf8')) } catch (e) { rec.errors.push(`不是合法的 JSON：${e.message}`) }
    return rec
  })
}

/** 用按钮记录算出这个库的几个特征：给 recommend 算距离、给卡片选项写三个特征用。中档高度 / 圆角 / 字号缺任何一个就没有特征（这个库不参与推荐） */
export function traitsOf(button) {
  if (!button || missingTraits(button).length) return null
  const md = button.sizes.md
  return { buttonHeight: md.height, buttonRadius: button.shape.radius, fontSize: md.fontSize, hover: button.variants?.primary?.states?.hover?.light?.fill ?? null }
}

/**
 * 合并随包索引与项目预设包。
 *   bundled    已加载的随包索引（默认读随包文件；测试里传夹具）
 *   presetsDir 项目的 design-system/presets 目录（可省）
 *   selected   锚点里选中的库键；被选中的预设包校验失败时抛 PresetError(exit 2)
 * 返回 { libs, presets, packs, warnings }：libs[库键] = { key, name, version, platform, license, source: 'bundled'|'project', traits }
 */
export function loadIndex({ bundled = loadBundledIndex(), presetsDir = null, selected = [] } = {}) {
  const libs = {}; const presets = {}; const packs = []; const warnings = []
  for (const [key, meta] of Object.entries(bundled.libs)) {
    presets[key] = bundled.presets[key] || {}
    libs[key] = { key, ...meta, source: 'bundled', traits: traitsOf(presets[key].button) }
  }
  for (const p of discoverPacks(presetsDir)) {
    let errors = [...p.errors]; let pw = []
    if (!errors.length) { const v = validatePack(p.raw, { fileName: p.name }); errors = v.errors; pw = v.warnings }
    packs.push({ lib: p.lib, name: p.name, file: p.file, sha256: p.sha256, valid: errors.length === 0, errors, warnings: pw })
    if (errors.length === 0) {
      const meta = p.raw.pack
      presets[p.lib] = p.raw.presets
      libs[p.lib] = { key: p.lib, name: `${meta.displayName}（项目自备）`, version: meta.version, platform: meta.platform, license: meta.license, source: 'project', packSource: meta.source, traits: traitsOf(p.raw.presets.button) }
    } else if (selected.includes(p.lib)) {
      throw new PresetError(`项目预设包 ${p.file} 没通过校验，不能套用`, { code: 'BAD_PACK', exit: 2, details: errors })
    } else {
      warnings.push(`项目预设包 ${p.file} 没通过校验，已忽略：${errors[0]}${errors.length > 1 ? `（共 ${errors.length} 条，用 components validate 看全部）` : ''}`)
    }
  }
  for (const s of selected) {
    if (!Object.hasOwn(libs, s)) {
      throw new PresetError(s.startsWith('user:') ? `锚点里选了 ${s}，但项目里没有这个预设包（design-system/presets/${s.slice(5)}.json）` : `锚点里选了 ${s}，但没有这个库`, { code: 'NO_LIB', exit: 2, details: [`可用：${Object.keys(libs).join('、')}`] })
    }
  }
  return { libs, presets, packs, warnings }
}
