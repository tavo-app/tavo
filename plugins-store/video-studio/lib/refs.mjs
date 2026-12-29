// 参考包 eas.video.ref/1（P-B）：<项目>/video/refs/<id>.json，一个文件一条参考（第三方作品的灵感摘录，不是素材）。
// 开放格式——任何插件 / 人手都能往 video/refs/ 放；导演台只读它、展示它、让 AI 读它，不联网、不抓取。
// 来源不可信（可能是别人 push 过来的、或别的插件写的）：读入时严格校验、控制字符清掉、链接只认 http(s)、
// 超 256KB / 软链 / 非普通文件一律跳过；id 一律取自文件名（不取包内字段，不用来拼路径）。
import fs from 'node:fs'
import path from 'node:path'
import { VideoError } from './project.mjs'

export const REF_SCHEMA = 'eas.video.ref/1'
export const REF_MAX_BYTES = 256 * 1024
export const REF_MAX = 200
const KEYS = ['schema', 'id', 'title', 'author', 'source', 'tags', 'excerpt', 'note', 'addedAt']
const FILE_ID = /^[^\\/\u0000-\u001f\u007f.][^\\/\u0000-\u001f\u007f]{0,95}$/   // 用户拖进来的文件名什么样都可能（中文、空格）：只禁路径分隔符、控制符、前导点
const CTRL = /[\u0000-\u0008\u000b-\u001f\u007f‎‏‪-‮⁦-⁩]/g   // 保留换行；去掉控制符与双向覆盖符

const text = (v, max) => String(v ?? '').replace(CTRL, '').trim().slice(0, max)
const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o)

export function validateRef(raw) {
  if (!isObj(raw)) return { ok: false, reason: '不是 JSON 对象' }
  if (raw.schema !== REF_SCHEMA) return { ok: false, reason: `schema 应为 ${REF_SCHEMA}` }
  const extra = Object.keys(raw).find((k) => !KEYS.includes(k)); if (extra) return { ok: false, reason: `不认识的字段 ${extra}` }
  const len = (k, max, req) => { const v = raw[k]; if (v == null || v === '') return req ? `缺少 ${k}` : null; if (typeof v !== 'string') return `${k} 应为字符串`; return v.length > max ? `${k} 超过 ${max} 字` : null }
  for (const [k, max, req] of [['id', 64, false], ['title', 120, true], ['author', 80, false], ['excerpt', 600, false], ['note', 300, false], ['addedAt', 40, false]]) { const e = len(k, max, req); if (e) return { ok: false, reason: e } }
  if (raw.id != null && raw.id !== '' && !FILE_ID.test(raw.id)) return { ok: false, reason: 'id 不合规（不能含路径分隔符 / 控制符，不能以点开头）' }
  let source = { name: '', url: '' }
  if (raw.source != null) {
    if (!isObj(raw.source)) return { ok: false, reason: 'source 应为对象' }
    const bad = Object.keys(raw.source).find((k) => k !== 'name' && k !== 'url'); if (bad) return { ok: false, reason: `source 里不认识 ${bad}` }
    if (raw.source.name != null && (typeof raw.source.name !== 'string' || raw.source.name.length > 40)) return { ok: false, reason: 'source.name 应为 ≤40 字的字符串' }
    const url = raw.source.url
    if (url != null && url !== '') {
      if (typeof url !== 'string' || url.length > 300) return { ok: false, reason: 'source.url 应为 ≤300 字的字符串' }
      let u; try { u = new URL(url) } catch { return { ok: false, reason: 'source.url 不是有效链接' } }
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, reason: 'source.url 只允许 http(s)' }
      source.url = u.href
    }
    source.name = text(raw.source.name, 40)
  }
  if (raw.tags != null) {
    if (!Array.isArray(raw.tags) || raw.tags.length > 8 || raw.tags.some((t) => typeof t !== 'string' || t.length > 24)) return { ok: false, reason: 'tags 应为 ≤8 个、每个 ≤24 字的字符串数组' }
  }
  return { ok: true, ref: { schema: REF_SCHEMA, id: text(raw.id, 64), title: text(raw.title, 120).replace(/\n/g, ' '), author: text(raw.author, 80).replace(/\n/g, ' '), source, tags: (raw.tags ?? []).map((t) => text(t, 24).replace(/\n/g, ' ')).filter(Boolean), excerpt: text(raw.excerpt, 600), note: text(raw.note, 300), addedAt: text(raw.addedAt, 40) } }
}

const dirOf = (cwd) => {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw new VideoError('no-project', '缺少宿主项目上下文')
  return path.join(fs.realpathSync(cwd), 'video', 'refs')
}

// 读一个文件：lstat 必须是普通文件（软链、目录、设备都不要），大小有上限；返回 {ref} 或 {reason}
function readOne(dir, name) {
  const f = path.join(dir, name)
  let st; try { st = fs.lstatSync(f) } catch { return { reason: '读不到' } }
  if (st.isSymbolicLink()) return { reason: '是软链接，已跳过' }
  if (!st.isFile()) return { reason: '不是普通文件' }
  if (st.size > REF_MAX_BYTES) return { reason: '超过 256KB' }
  let raw; try { raw = JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return { reason: '不是合法 JSON' } }
  const v = validateRef(raw); if (!v.ok) return { reason: v.reason }
  return { ref: { ...v.ref, id: name.slice(0, -5) } }
}

export function listRefs(cwd) {
  const dir = dirOf(cwd)
  let names; try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort().slice(0, REF_MAX) } catch { return { refs: [], skipped: [] } }
  const refs = [], skipped = []
  for (const n of names) {
    if (!FILE_ID.test(n.slice(0, -5))) { skipped.push({ file: n, reason: '文件名不合规' }); continue }
    const r = readOne(dir, n); if (r.ref) refs.push(r.ref); else skipped.push({ file: n, reason: r.reason })
  }
  refs.sort((a, b) => (b.addedAt || '').localeCompare(a.addedAt || '') || a.id.localeCompare(b.id))
  return { refs, skipped }
}

export function getRef(cwd, id) {
  if (typeof id !== 'string' || !FILE_ID.test(id)) throw new VideoError('bad-ref', '参考 id 不合规')
  const r = readOne(dirOf(cwd), id + '.json')
  if (!r.ref) throw new VideoError('no-ref', `没有这条参考：${id}`)
  return r.ref
}

export function removeRef(cwd, id) {
  if (typeof id !== 'string' || !FILE_ID.test(id)) throw new VideoError('bad-ref', '参考 id 不合规')
  const f = path.join(dirOf(cwd), id + '.json')
  let st; try { st = fs.lstatSync(f) } catch { throw new VideoError('no-ref', `没有这条参考：${id}`) }
  if (!st.isFile()) throw new VideoError('no-ref', `没有这条参考：${id}`)   // 软链 / 目录：不碰
  fs.unlinkSync(f)
  return { removed: id }
}
