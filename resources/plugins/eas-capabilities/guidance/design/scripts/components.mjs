#!/usr/bin/env node
// components.mjs — 组件预设：推荐库、并排比较、套用、检查、校验预设包。零依赖、不联网，只写 --out 指定的目录。
//
//   node components.mjs recommend --anchors design-system/anchors.json
//   node components.mjs compare --component button --anchors design-system/anchors.json
//   node components.mjs apply --anchors design-system/anchors.json [--out design-system/] [--lib antd] [--pick button=antd,switch=arco] [--preview]
//   node components.mjs check --dir design-system/
//   node components.mjs validate <预设包文件> [--json]
//
// 随包索引：references/component-presets.json；项目预设包：<锚点所在目录>/presets/<名字>.json（库键 user:<名字>）。
// 退出码：0 正常 · 1 校验未通过 / 产物不同步 · 2 输入有问题 · 3 找不到随包索引。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { VERSION, assertOutputWritable, derive, generatedVersion, writeAll } from './derive.mjs'
import { PresetError, loadBundledIndex, loadIndex, sha256Of } from './components/loader.mjs'
import { emitComponent } from './components/emit.mjs'
import { PREVIEW_CSS, previewText, renderComponentsBody } from './components/preview.mjs'
import { buildComponentsJson, buildMarkdownSection } from './components/report.mjs'
import { normalizeSelection, platformKind, resolveSelection, selectedLibs } from './components/select.mjs'
import { snapComponent } from './components/snap.mjs'
import { COMPONENT_LABEL, INDEX_SCHEMA, READY_COMPONENTS, THRESHOLDS } from './components/vocab.mjs'
import { validatePack } from './components/validate.mjs'

const hasContent = (preset) => !!preset && (preset.sizes || preset.variants)

// ───────────────────────── 注入 derive ─────────────────────────
/**
 * 套用预设：拿 derive() 算好的结果 r，返回要并入产物的片段；没有任何组件被套用也没有回落时返回 null。
 *   loaded    loadIndex() 的结果（随包索引 + 项目预设包）
 *   selection 规范化后的 anchors.components
 *   indexSha  随包索引的内容哈希（写进 components.json，check 时核对）
 */
export function applyPresets(r, { loaded, selection, indexSha }) {
  const { picks, warnings } = resolveSelection(selection, loaded.libs, r.anchors.platform)
  const modes = Object.keys(r.themes)
  const applied = []; const fallbacks = []
  for (const component of READY_COMPONENTS) {
    const key = picks[component]
    if (!key) continue
    const lib = loaded.libs[key]; const preset = loaded.presets[key]?.[component]
    if (!hasContent(preset)) {
      // 库里没有这个组件，或它没法当预设用（勾选图标是 SVG、输入框是裸输入……）：记录里 gaps 的第一条写着原因
      const why = preset?.gaps?.[0]?.reason
      fallbacks.push({ component, reason: `${lib.name}没有${COMPONENT_LABEL[component]}${why ? `：${why}` : ''}` })
      continue
    }
    const snapped = snapComponent(component, preset, r)
    applied.push({ component, lib, preset, snapped, emitted: emitComponent(component, preset, snapped, r) })
  }
  if (!applied.length && !fallbacks.length) return null

  const common = {}; const theme = Object.fromEntries(modes.map((m) => [m, {}]))
  const componentTokens = {}; const themeTokens = Object.fromEntries(modes.map((m) => [m, {}]))
  const checks = []
  for (const a of applied) {
    Object.assign(common, a.emitted.vars.common)
    for (const m of modes) { Object.assign(theme[m], a.emitted.vars.theme[m]); Object.assign(themeTokens[m], a.emitted.themeTokens[m]) }
    componentTokens[a.component] = a.emitted.tokens
    checks.push(...a.emitted.checks.map((c) => ({ ...c, id: c.id })))
  }
  const alignment = applied.flatMap((a) => a.snapped.alignment)
  const state = { applied, fallbacks, alignment }
  const usedPacks = loaded.packs.filter((p) => p.valid && applied.some((a) => a.lib.key === p.lib))
  const allNames = new Set([...Object.keys(common), ...modes.flatMap((m) => Object.keys(theme[m]))])
  const lang = r.anchors.lang === 'en' ? 'en' : 'zh'
  return {
    componentTokens, themeTokens, cssVars: { common, theme }, checks, warnings, alignment,
    markdown: buildMarkdownSection(state),
    componentsJson: buildComponentsJson({ anchorsComponents: selection, indexInfo: { schema: INDEX_SCHEMA, sha256: indexSha }, packs: usedPacks, vars: { common, theme }, ...state }),
    preview: { css: PREVIEW_CSS, title: previewText(lang).title, note: previewText(lang).note, body: renderComponentsBody(applied, allNames, lang) },
    applied: applied.map((a) => ({ component: a.component, lib: a.lib.key, source: a.lib.source, deviations: a.snapped.deviations })),
    fallbacks,
  }
}

/**
 * 给 derive 用的注入对象：先读索引与预设包、校验选择（有问题抛 PresetError，exit 2 / 3），再交一个 applyPresets(r)。
 *   anchorsPath  锚点文件路径：预设包目录是它所在目录下的 presets/
 */
export function createInjector({ anchorsPath, components, bundled }) {
  const selection = normalizeSelection(components)
  const presetsDir = path.join(path.dirname(path.resolve(anchorsPath)), 'presets')
  const index = bundled || loadBundledIndex()
  const loaded = loadIndex({ bundled: index, presetsDir, selected: selectedLibs(selection) })
  const indexSha = sha256Of(JSON.stringify(index))
  return { loaded, selection, applyPresets: (r) => applyPresets(r, { loaded, selection, indexSha }) }
}

// ───────────────────────── 推荐与比较 ─────────────────────────
const readAnchors = (file) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) { throw new PresetError(`读不了锚点文件 ${file}：${e.message}`) }
}
const baseResult = (anchors) => { const { components, ...rest } = anchors; return derive(rest) }
const pillPx = (t) => (t.buttonRadius === 'pill' ? t.buttonHeight / 2 : t.buttonRadius)

/** 与项目平台匹配的库，按「按钮中档高 / 圆角 / 字号」与项目令牌的距离升序；最近的标推荐 */
export function recommend(anchors, loaded) {
  const r = baseResult(anchors)
  const kind = platformKind(anchors.platform)
  const rows = Object.values(loaded.libs).filter((l) => l.platform === kind && l.traits).map((l) => {
    const t = l.traits
    const distance = 0.5 * Math.abs(t.buttonHeight - r.ctl.md) / r.ctl.md + 0.3 * Math.abs(pillPx(t) - r.radius.sm) / Math.max(r.radius.sm, 4) + 0.2 * Math.abs(t.fontSize - r.sizes.md) / r.sizes.md
    return { lib: l.key, name: l.name, source: l.source, distance: Math.round(distance * 1000) / 1000, traits: t, recommended: false }
  }).sort((a, b) => a.distance - b.distance || (a.lib < b.lib ? -1 : 1))
  if (rows.length) rows[0].recommended = true
  return rows
}

/** 某个组件在各库吸附后的并排数值 */
export function compare(component, anchors, loaded) {
  if (!READY_COMPONENTS.includes(component)) throw new PresetError(`组件 ${component} 本版本尚未支持（可用：${READY_COMPONENTS.join('、')}）`)
  const r = baseResult(anchors)
  const kind = platformKind(anchors.platform)
  return Object.values(loaded.libs).filter((l) => l.platform === kind).map((l) => {
    const preset = loaded.presets[l.key]?.[component]
    if (!hasContent(preset)) return { lib: l.key, name: l.name, source: l.source, available: false, fallback: `${l.name}没有${COMPONENT_LABEL[component]}` }
    const s = snapComponent(component, preset, r)
    return { lib: l.key, name: l.name, source: l.source, available: true, snapped: Object.fromEntries(s.items.map((i) => [i.var.replace(`--c-${component}-`, ''), i.to])), deviations: s.deviations, alignment: s.alignment.map((a) => a.message) }
  })
}

// ───────────────────────── 命令行 ─────────────────────────
const arg = (argv, k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined }
const fail = (msg, code = 2, details = []) => { console.error(msg); for (const d of details) console.error(`  ${d}`); process.exit(code) }
const writeJson = (file, obj) => fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n')

function formatDeviations(c) {
  const L = []
  for (const a of c.applied) {
    const rows = a.deviations.filter((d) => d.level !== 'log')
    L.push(`${COMPONENT_LABEL[a.component]}（${a.lib}）：${rows.length ? rows.map((d) => `${d.slot} ${d.from}→${d.to}（${d.by}${d.unit ?? 'px'}）`).join('；') : '没有需要留意的偏差'}${a.deviations.length > rows.length ? `；另有 ${a.deviations.length - rows.length} 处 ≤ ${THRESHOLDS.logPx}px` : ''}`)
  }
  for (const f of c.fallbacks) L.push(`${COMPONENT_LABEL[f.component]}：跟随推导（${f.reason}）`)
  for (const a of c.alignment) L.push(`提醒：${a.message}`)
  for (const w of c.warnings) L.push(`提醒：${w}`)
  return L
}

/** --pick 的写法：组件=库,组件=库 */
function parsePicks(text) {
  return Object.fromEntries(text.split(',').filter(Boolean).map((kv) => {
    const i = kv.indexOf('=')
    if (i <= 0 || i === kv.length - 1) fail(`--pick 的写法是 组件=库,组件=库（例如 button=antd,switch=derive），收到 ${JSON.stringify(kv)}`)
    return [kv.slice(0, i), kv.slice(i + 1)]
  }))
}

export async function main(argv) {
  const [cmd, ...rest] = argv
  try {
    if (cmd === 'validate') {
      const file = rest.find((a) => !a.startsWith('--'))
      if (!file) fail('用法：components validate <预设包文件> [--json]')
      if (!fs.existsSync(file)) fail(`文件不存在：${file}`)
      if (fs.statSync(file).size > THRESHOLDS.maxPackBytes) fail(`${file}：超过 ${THRESHOLDS.maxPackBytes / 1024} KB`, 1)
      let obj
      try { obj = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) { fail(`${file} 不是合法的 JSON：${e.message}`) }
      const res = validatePack(obj, { fileName: path.basename(file, '.json') })
      if (rest.includes('--json')) console.log(JSON.stringify(res, null, 2))
      else {
        for (const e of res.errors) console.log(`错误  ${e}`)
        for (const w of res.warnings) console.log(`警告  ${w}`)
        console.log(res.errors.length ? `\n${res.errors.length} 条错误，不能套用。` : `\n通过${res.warnings.length ? `（${res.warnings.length} 条警告）` : ''}。`)
      }
      process.exit(res.errors.length ? 1 : 0)
    }
    if (cmd === 'recommend' || cmd === 'compare') {
      const anchorsPath = arg(rest, '--anchors') || 'design-system/anchors.json'
      const anchors = readAnchors(anchorsPath)
      const loaded = loadIndex({ bundled: loadBundledIndex(), presetsDir: path.join(path.dirname(path.resolve(anchorsPath)), 'presets') })
      for (const w of loaded.warnings) console.error(`提醒：${w}`)
      if (cmd === 'recommend') console.log(JSON.stringify(recommend(anchors, loaded), null, 2))
      else {
        const component = arg(rest, '--component')
        if (!component) fail('用法：components compare --component <组件> [--anchors design-system/anchors.json]')
        console.log(JSON.stringify(compare(component, anchors, loaded), null, 2))
      }
      return
    }
    if (cmd === 'apply') {
      const anchorsPath = arg(rest, '--anchors') || 'design-system/anchors.json'
      const outDir = arg(rest, '--out') || path.dirname(anchorsPath)
      const lib = arg(rest, '--lib'); const pick = arg(rest, '--pick')
      const raw = readAnchors(anchorsPath)
      if (lib || pick) {
        // --lib：整套选，换掉原来的选择；只有 --pick：在原有选择上逐个调整（原有的 lib 与其它 picks 保留）
        const picks = pick ? parsePicks(pick) : null
        raw.components = lib ? { lib, ...(picks ? { picks } : {}) } : { ...normalizeSelection(raw.components), picks: { ...normalizeSelection(raw.components)?.picks, ...picks } }
      }
      if (!raw.components) fail('没有要套用的选择：用 --lib <库> 或 --pick 组件=库,…，或先在 anchors.json 里写 components')
      raw.components = normalizeSelection(raw.components)
      // 先在内存里推导：选择有问题时退出码 2，anchors.json 与已有产物原样不动
      let r
      try { r = derive(raw, { components: createInjector({ anchorsPath, components: raw.components }) }) } catch (e) {
        if (e instanceof PresetError) throw e
        fail(`输入有问题：${e.message}`)
      }
      // --out 里撞上项目自己的 components.json（shadcn）：锚点和产物都不动，退出码 2（审查 S-8）
      try { assertOutputWritable(r, outDir) } catch (e) { if (e.exit) fail(e.message, e.exit); throw e }
      writeJson(anchorsPath, raw)
      writeAll(r, outDir, { preview: rest.includes('--preview') })
      for (const c of r.checks) if (!c.ok) console.log(`未通过  ${c.label}  ${c.detail}`)
      if (r.components) for (const line of formatDeviations(r.components)) console.log(line)
      else console.log('没有任何组件被套用（都按推导）。')
      console.log(`\n已写入 ${outDir}/`)
      process.exit(r.checks.some((c) => !c.ok) ? 1 : 0)
    }
    if (cmd === 'check') {
      const dir = arg(rest, '--dir') || 'design-system'
      const anchorsPath = path.join(dir, 'anchors.json')
      if (!fs.existsSync(anchorsPath)) fail(`找不到 ${anchorsPath}`)
      const raw = readAnchors(anchorsPath)
      const injector = raw.components ? createInjector({ anchorsPath, components: raw.components }) : undefined
      const r = derive(raw, { components: injector })
      // 在系统临时目录里重新写一遍再逐个比；用完（含出错）一定清掉，不在用户项目里留东西
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cmp-check-'))
      const diffs = []
      try {
        writeAll(r, tmp, { preview: false })
        for (const f of ['tokens.json', 'tokens.css', 'DESIGN-SYSTEM.md', ...(r.components ? ['components.json'] : [])]) {
          const disk = path.join(dir, f)
          if (!fs.existsSync(disk)) diffs.push(`${f}：磁盘上没有`)
          else if (fs.readFileSync(disk, 'utf8') !== fs.readFileSync(path.join(tmp, f), 'utf8')) diffs.push(`${f}：与按 anchors.json 重新推导的结果不一致`)
        }
      } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
      // 磁盘上的产物是旧版脚本生成的：内容对不上是正常的（新版的产物多了东西），不是谁手改了——单独说明，别让人去找不存在的手改
      const cssOnDisk = path.join(dir, 'tokens.css')
      const diskVersion = fs.existsSync(cssOnDisk) ? generatedVersion(fs.readFileSync(cssOnDisk, 'utf8')) : null
      if (diffs.length && diskVersion && diskVersion !== VERSION) {
        fail(`这些产物是旧版推导脚本（版本 ${diskVersion}）生成的，现在是版本 ${VERSION}，内容会有出入：\n${diffs.map((d) => `  ${d}`).join('\n')}\n重新推导一次即可（derive 或 components apply），数值不会变。`, 1)
      }
      if (!raw.components && fs.existsSync(path.join(dir, 'components.json'))) diffs.push('components.json：锚点里已经没有 components，这份文件过期了')
      if (diffs.length) fail(`产物与锚点不同步：\n${diffs.map((d) => `  ${d}`).join('\n')}\n改锚点后重新推导（derive 或 components apply），不要手改生成物；预设包被改过也要重新推导。`, 1)
      console.log('产物与锚点同步。')
      return
    }
    fail('用法：components recommend|compare|apply|check|validate <参数…>')
  } catch (e) {
    if (e instanceof PresetError) fail(`${e.message}`, e.exit, e.details)
    throw e
  }
}

const isMain = (() => { try { return !!process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href } catch { return false } })()
if (isMain) main(process.argv.slice(2)).catch((e) => { console.error(e); process.exit(2) })
