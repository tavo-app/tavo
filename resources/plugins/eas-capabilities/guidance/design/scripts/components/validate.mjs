// 组件预设记录、项目预设包、随包索引的校验。严格白名单：词表之外的键一律报错，不是忽略。
// 返回 { errors: string[], warnings: string[] }；每条是「路径：说明」，给人读也给 AI 读。
import { COMPONENTS, DISABLED_KINDS, FOCUS_KINDS, INDEX_SCHEMA, LIMITS, MODES, ROLES, SCHEMAS, SIZE_KEYS, SLOT_VOCAB, TIER_KEYS, isReady } from './vocab.mjs'

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x)
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype'])
const inRange = (v, [lo, hi]) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi

function exactKeys(obj, allowed, path, errors) {
  for (const k of Object.keys(obj)) {
    if (FORBIDDEN.has(k)) errors.push(`${path}.${k}：不允许的键`)
    else if (!allowed.includes(k)) errors.push(`${path}.${k}：词表之外的键（允许：${allowed.join(' / ') || '无'}）`)
  }
}
function num(v, field, path, errors) {
  if (!inRange(v, LIMITS[field])) errors.push(`${path}：${field} 要是 ${LIMITS[field][0]} 到 ${LIMITS[field][1]} 之间的数，收到 ${JSON.stringify(v)}`)
}
function oneOf(v, list, path, errors, what) {
  if (!list.includes(v)) errors.push(`${path}：${what}要在 ${list.join(' / ')} 里，收到 ${JSON.stringify(v)}`)
}

/** 状态动作：null | 'up' | 'down' | 'role:<角色>' | 'shadow:<档>'；slot 决定可用的角色词表 */
function validateMove(v, slot, path, errors) {
  const vocab = SLOT_VOCAB[slot]
  if (v === null) return
  if (vocab === 'shadow') {
    if (!(typeof v === 'string' && v.startsWith('shadow:') && ROLES.shadow.includes(v.slice(7)))) errors.push(`${path}：阴影槽位的动作要是 null 或 shadow:<${ROLES.shadow.join('|')}>，收到 ${JSON.stringify(v)}`)
    return
  }
  if (v === 'up' || v === 'down') return
  if (typeof v === 'string' && v.startsWith('role:') && ROLES[vocab].includes(v.slice(5))) return
  errors.push(`${path}：动作要是 null / up / down / role:<${vocab} 角色>，收到 ${JSON.stringify(v)}`)
}

function validateVariants(variants, schema, path, errors) {
  if (!isObj(variants)) { errors.push(`${path}：要是对象`); return }
  exactKeys(variants, schema.variants.names, path, errors)
  for (const [name, v] of Object.entries(variants)) {
    if (!schema.variants.names.includes(name) || !isObj(v)) { if (!isObj(v) && schema.variants.names.includes(name)) errors.push(`${path}.${name}：要是对象`); continue }
    const p = `${path}.${name}`
    exactKeys(v, [...schema.variants.slots, 'states'], p, errors)
    for (const slot of schema.variants.slots) {
      if (!(slot in v)) continue
      const vocab = SLOT_VOCAB[slot]
      oneOf(v[slot], ROLES[vocab], `${p}.${slot}`, errors, `${slot} 的角色`)
    }
    if ('states' in v) {
      if (!isObj(v.states)) { errors.push(`${p}.states：要是对象`); continue }
      exactKeys(v.states, schema.variants.states, `${p}.states`, errors)
      for (const [st, byMode] of Object.entries(v.states)) {
        if (!schema.variants.states.includes(st)) continue
        if (!isObj(byMode)) { errors.push(`${p}.states.${st}：要是 { light, dark } 对象`); continue }
        exactKeys(byMode, MODES, `${p}.states.${st}`, errors)
        for (const [mode, moves] of Object.entries(byMode)) {
          if (!MODES.includes(mode)) continue
          if (!isObj(moves)) { errors.push(`${p}.states.${st}.${mode}：要是对象`); continue }
          exactKeys(moves, schema.variants.slots, `${p}.states.${st}.${mode}`, errors)
          for (const [slot, mv] of Object.entries(moves)) if (schema.variants.slots.includes(slot)) validateMove(mv, slot, `${p}.states.${st}.${mode}.${slot}`, errors)
        }
      }
    }
  }
}

/** 校验一个组件的记录（随包索引与预设包共用） */
export function validateRecord(component, rec, path = component) {
  const errors = []; const warnings = []
  if (!Object.hasOwn(COMPONENTS, component)) { errors.push(`${path}：词表之外的组件（允许：${Object.keys(COMPONENTS).join(' / ')}）`); return { errors, warnings } }
  if (!isReady(component) || !SCHEMAS[component]) { warnings.push(`${path}：本版本的引擎尚未支持「${component}」（阶段 ${COMPONENTS[component]}），已忽略`); return { errors, warnings } }
  if (!isObj(rec)) { errors.push(`${path}：要是对象`); return { errors, warnings } }
  const schema = SCHEMAS[component]
  exactKeys(rec, ['tiers', 'merged', 'sizes', 'shape', 'variants', 'focus', 'disabled', 'gaps', ...Object.keys(schema.extra || {})], path, errors)

  if ('sizes' in rec) {
    const keys = schema.sizes.keys || TIER_KEYS // 引擎只读项目的 sm / md / lg 三档；库自己的 xs / xl 记在 tiers 与 merged 里（只用于说明）
    if (!isObj(rec.sizes)) errors.push(`${path}.sizes：要是对象`)
    else {
      exactKeys(rec.sizes, keys, `${path}.sizes`, errors)
      for (const [k, s] of Object.entries(rec.sizes)) {
        if (!keys.includes(k)) continue
        if (!isObj(s)) { errors.push(`${path}.sizes.${k}：要是对象`); continue }
        exactKeys(s, schema.sizes.fields, `${path}.sizes.${k}`, errors)
        for (const f of schema.sizes.fields) if (f in s) num(s[f], f, `${path}.sizes.${k}.${f}`, errors)
      }
      // 同一字段在各档上严格递增（高度、轨道高）
      for (const f of ['height', 'trackH']) {
        if (!schema.sizes.fields.includes(f)) continue
        const seq = TIER_KEYS.filter((k) => isObj(rec.sizes[k]) && typeof rec.sizes[k][f] === 'number').map((k) => [k, rec.sizes[k][f]])
        for (let i = 1; i < seq.length; i++) if (!(seq[i][1] > seq[i - 1][1])) errors.push(`${path}.sizes：${f} 要随档位严格递增（${seq.map(([k, v]) => `${k}=${v}`).join(' / ')}）`)
      }
    }
  }
  if ('tiers' in rec) {
    if (!isObj(rec.tiers)) errors.push(`${path}.tiers：要是对象`)
    else { exactKeys(rec.tiers, TIER_KEYS, `${path}.tiers`, errors); for (const [k, v] of Object.entries(rec.tiers)) if (TIER_KEYS.includes(k)) oneOf(v, SIZE_KEYS, `${path}.tiers.${k}`, errors, '库的档位') }
  }
  if ('merged' in rec) {
    if (!Array.isArray(rec.merged)) errors.push(`${path}.merged：要是数组`)
    else for (const [i, v] of rec.merged.entries()) oneOf(v, SIZE_KEYS, `${path}.merged[${i}]`, errors, '被并入的档位')
  }
  if ('shape' in rec) {
    if (!isObj(rec.shape)) errors.push(`${path}.shape：要是对象`)
    else {
      exactKeys(rec.shape, schema.shape, `${path}.shape`, errors)
      if ('radius' in rec.shape && rec.shape.radius !== 'pill') num(rec.shape.radius, 'radius', `${path}.shape.radius`, errors)
      if ('borderWidth' in rec.shape) num(rec.shape.borderWidth, 'borderWidth', `${path}.shape.borderWidth`, errors)
      if ('columnBorder' in rec.shape) num(rec.shape.columnBorder, 'columnBorder', `${path}.shape.columnBorder`, errors)
      for (const wf of ['weight', 'titleWeight', 'headWeight']) if (wf in rec.shape && !(Number.isInteger(rec.shape[wf]) && inRange(rec.shape[wf], LIMITS[wf]))) errors.push(`${path}.shape.${wf}：要是 ${LIMITS[wf][0]} 到 ${LIMITS[wf][1]} 的整数，收到 ${JSON.stringify(rec.shape[wf])}`)
    }
  }
  if ('variants' in rec) validateVariants(rec.variants, schema, `${path}.variants`, errors)
  if ('focus' in rec && rec.focus !== null) {
    const f = rec.focus
    if (!isObj(f)) errors.push(`${path}.focus：要是 null 或对象`)
    else {
      exactKeys(f, ['kind', 'width', 'offset', 'alpha'], `${path}.focus`, errors)
      oneOf(f.kind, FOCUS_KINDS, `${path}.focus.kind`, errors, '焦点环样式')
      num(f.width, 'focusWidth', `${path}.focus.width`, errors); num(f.offset, 'focusOffset', `${path}.focus.offset`, errors); num(f.alpha, 'alpha', `${path}.focus.alpha`, errors)
    }
  }
  if ('disabled' in rec) {
    if (!isObj(rec.disabled)) errors.push(`${path}.disabled：要是对象`)
    else { exactKeys(rec.disabled, ['kind'], `${path}.disabled`, errors); oneOf(rec.disabled.kind, DISABLED_KINDS, `${path}.disabled.kind`, errors, '禁用写法') }
  }
  if ('gaps' in rec) {
    if (!Array.isArray(rec.gaps)) errors.push(`${path}.gaps：要是数组`)
    else for (const [i, g] of rec.gaps.entries()) {
      if (!isObj(g)) { errors.push(`${path}.gaps[${i}]：要是 { path, reason }`); continue }
      exactKeys(g, ['path', 'reason'], `${path}.gaps[${i}]`, errors)
      for (const k of ['path', 'reason']) if (typeof g[k] !== 'string' || !g[k].trim()) errors.push(`${path}.gaps[${i}].${k}：要是非空字符串`)
    }
  }
  for (const [key, fields] of Object.entries(schema.extra || {})) {
    if (!(key in rec)) continue
    if (!isObj(rec[key])) { errors.push(`${path}.${key}：要是对象`); continue }
    exactKeys(rec[key], fields, `${path}.${key}`, errors)
    for (const f of fields) if (f in rec[key]) num(rec[key][f], f, `${path}.${key}.${f}`, errors)
  }
  return { errors, warnings }
}

/**
 * 按钮记录里 recommend 要用的三个数（中档高度 / 圆角 / 中档字号）缺了哪些（给路径名）。
 * 缺任何一个，这个库就算不出与项目令牌的距离，不参与推荐（仍可用 compare 对比、apply --lib / --pick 手动选）；
 * 预设包允许只写部分，所以它在校验里只是警告，不是错误。
 */
export function missingTraits(button) {
  const md = button?.sizes?.md
  const radius = button?.shape?.radius
  const miss = []
  if (typeof md?.height !== 'number') miss.push('sizes.md.height')
  if (typeof radius !== 'number' && radius !== 'pill') miss.push('shape.radius')
  if (typeof md?.fontSize !== 'number') miss.push('sizes.md.fontSize')
  return miss
}

const PACK_META = ['name', 'displayName', 'version', 'platform', 'license', 'source']
export const PACK_NAME_RE = /^[a-z][a-z0-9-]{0,31}$/

/** 校验一个项目预设包（已 JSON.parse 的对象）。fileName 是不含扩展名的文件名，必须等于 pack.name */
export function validatePack(obj, { fileName } = {}) {
  const errors = []; const warnings = []
  if (!isObj(obj)) { errors.push('文件顶层要是对象'); return { errors, warnings } }
  exactKeys(obj, ['schema', 'pack', 'presets'], '', errors)
  if (obj.schema !== INDEX_SCHEMA) errors.push(`schema：本版本只认 ${INDEX_SCHEMA}，收到 ${JSON.stringify(obj.schema)}`)
  if (!isObj(obj.pack)) errors.push('pack：要是对象')
  else {
    exactKeys(obj.pack, PACK_META, 'pack', errors)
    for (const k of PACK_META) {
      const v = obj.pack[k]
      if (typeof v !== 'string' || !v.trim()) errors.push(`pack.${k}：必填，要是非空字符串`)
      else if (v.length > 120) errors.push(`pack.${k}：不要超过 120 个字符`)
    }
    if (typeof obj.pack.name === 'string' && !PACK_NAME_RE.test(obj.pack.name)) errors.push('pack.name：只允许小写字母、数字、连字符，以字母开头，不超过 32 个字符')
    if (fileName !== undefined && obj.pack.name !== fileName) errors.push(`pack.name：要等于文件名（${fileName}），收到 ${JSON.stringify(obj.pack.name)}`)
    if (typeof obj.pack.platform === 'string' && !['web', 'mobile'].includes(obj.pack.platform)) errors.push('pack.platform：要是 web 或 mobile')
  }
  if (!isObj(obj.presets)) errors.push('presets：要是对象')
  else {
    for (const [component, rec] of Object.entries(obj.presets)) {
      if (FORBIDDEN.has(component)) { errors.push(`presets.${component}：不允许的键`); continue }
      const r = validateRecord(component, rec, `presets.${component}`)
      errors.push(...r.errors); warnings.push(...r.warnings)
      if (component === 'button' && isObj(rec) && ('sizes' in rec || 'shape' in rec || 'variants' in rec)) {
        const miss = missingTraits(rec)
        if (miss.length) warnings.push(`presets.button：缺 ${miss.join('、')}，这个库不参与 recommend 的推荐（仍可用 compare 对比、apply --lib / --pick 手动选）`)
      }
    }
  }
  return { errors, warnings }
}

/** 校验随包索引（生成器的输出）：和预设包同一套记录校验，外加多库的结构 */
export function validateIndex(index) {
  const errors = []; const warnings = []
  if (!isObj(index)) return { errors: ['索引顶层要是对象'], warnings }
  exactKeys(index, ['schema', 'source', 'libs', 'presets'], '', errors)
  if (index.schema !== INDEX_SCHEMA) errors.push(`schema：本版本只认 ${INDEX_SCHEMA}，收到 ${JSON.stringify(index.schema)}`)
  if (!isObj(index.libs) || !isObj(index.presets)) { errors.push('libs 与 presets 都要是对象'); return { errors, warnings } }
  for (const [lib, meta] of Object.entries(index.libs)) {
    if (!isObj(meta)) { errors.push(`libs.${lib}：要是对象`); continue }
    exactKeys(meta, ['name', 'version', 'platform', 'license', 'family', 'pkg'], `libs.${lib}`, errors)
    for (const k of ['name', 'version', 'license']) if (typeof meta[k] !== 'string' || !meta[k]) errors.push(`libs.${lib}.${k}：必填`)
    if (!['web', 'mobile'].includes(meta.platform)) errors.push(`libs.${lib}.platform：要是 web 或 mobile`)
    if (!(lib in index.presets)) errors.push(`libs.${lib}：presets 里没有它的预设`)
  }
  for (const [lib, comps] of Object.entries(index.presets)) {
    if (!(lib in index.libs)) errors.push(`presets.${lib}：libs 里没有这个库`)
    if (!isObj(comps)) { errors.push(`presets.${lib}：要是对象`); continue }
    for (const [component, rec] of Object.entries(comps)) {
      const r = validateRecord(component, rec, `presets.${lib}.${component}`)
      errors.push(...r.errors); warnings.push(...r.warnings)
    }
  }
  return { errors, warnings }
}
