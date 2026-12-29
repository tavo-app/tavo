// desk_asset 工具层（素材库的 AI 面）与面板专属动作。
// AI 能：list / get / add（放入）/ update（改标签备注）。**没有 remove / rename / 覆盖**——移出素材库只在面板（panel/grant，宿主注入 by）。
// 素材的名字、标签、备注是用户或 AI 写的文字，进工具结果前一律当不可信：去控制字符、中和宿主标记、截断。
import { exact } from './store.mjs'
import { PLATFORMS } from './platforms.mjs'
import { checkOne } from './mediaCheck.mjs'
import { mediaInfo } from './mediaCheck.mjs'

const fail = (message, code = 'INVALID_INPUT') => { throw Object.assign(new Error(message), { code }) }
const MARKERS = /【(?=(?:\/?宿主|卡片回应|协作请求|个人助理代|团队消息))/g

/** 不可信文字 → 安全文字（去控制字符、中和宿主标记、按码点截断） */
export function safeText(s, max) {
  const clean = String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(MARKERS, '[')
  const cps = Array.from(clean)
  return cps.length > max ? cps.slice(0, max).join('') : clean
}
const safeAsset = (a) => ({ ...a, name: safeText(a.name, 80), tags: (a.tags ?? []).map((t) => safeText(t, 40)), note: safeText(a.note, 500) })

const ACTIONS = ['list', 'get', 'add', 'update']

/** deps.usageMap()：Map<素材绝对路径, [{ batchId, title, platform }]>（server 用现有批次数据现算） */
export async function assetTool(args, assets, deps = {}) {
  const action = args?.action
  if (!ACTIONS.includes(action)) fail('action 只能是 list / get / add / update。移出素材库只有用户在面板里能做。')
  const usage = () => (deps.usageMap ? deps.usageMap() : new Map())
  switch (action) {
    case 'list': {
      exact(args, ['action', 'kind', 'tag', 'query', 'limit'], 'desk_asset 参数')
      const items = await assets.list({ kind: args.kind, tag: args.tag, query: args.query, limit: Math.min(Number(args.limit) || 50, 50) })
      const u = usage()
      return { items: items.map((a) => {
        let n = 0
        try { n = (u.get(assets.absPathOf(a)) ?? []).length } catch { n = 0 }
        return { id: a.id, name: safeText(a.name, 80), kind: a.kind, bytes: a.bytes, ...(a.width ? { width: a.width, height: a.height } : {}), ...(a.durationSec != null ? { durationSec: a.durationSec } : {}), tags: a.tags.map((t) => safeText(t, 40)), note: safeText(a.note, 500), usedIn: n, exists: a.exists }
      }) }
    }
    case 'get': {
      exact(args, ['action', 'id'], 'desk_asset 参数')
      const a = await assets.get(args.id)
      const info = a.exists && a.kind !== 'doc' ? mediaInfo(a.absPath) : null
      const specCheck = { ok: [], issues: {} }
      if (info && !info.error) {
        for (const p of PLATFORMS) {
          if (!p.media) continue
          const issues = checkOne(info, p.media).map((x) => x.message)
          if (issues.length) specCheck.issues[p.id] = issues; else specCheck.ok.push(p.id)
        }
      }
      return { asset: { ...safeAsset(a), absPath: a.absPath, specCheck, usedIn: usage().get(a.absPath) ?? [] } }
    }
    case 'add': {
      exact(args, ['action', 'path', 'paths', 'tags', 'note'], 'desk_asset 参数')
      if (args.path !== undefined && args.paths !== undefined) fail('path 和 paths 只能给一个')
      const paths = args.paths ?? (args.path !== undefined ? [args.path] : null)
      if (!paths) fail('要放入的文件：给 path（单个）或 paths（数组，最多 10 个）')
      const { items } = await assets.add({ paths, tags: args.tags, note: args.note })
      const n = (s) => items.filter((x) => x.status === s).length
      const refused = items.filter((x) => x.status === 'refused').map((x) => `${safeText(x.name, 60)}：${safeText(x.reason, 200)}`)
      return {
        items: items.map((x) => ({ status: x.status, name: safeText(x.name, 80), ...(x.asset ? { asset: safeAsset(x.asset) } : {}), ...(x.reason ? { reason: safeText(x.reason, 200) } : {}) })),
        summary: `放入 ${n('added')} 个、已在库里 ${n('duplicate')} 个、拒收 ${n('refused')} 个` + (refused.length ? `：${refused.join('；')}` : '')
      }
    }
    case 'update': {
      exact(args, ['action', 'id', 'tags', 'note'], 'desk_asset 参数')
      if (typeof args.id !== 'string' || !args.id) fail('缺少素材 id')
      return { asset: safeAsset(await assets.update(args.id, { tags: args.tags, note: args.note })) }
    }
  }
}

/** 面板专属：移出素材库、改标签备注。没有 by（宿主注入的面板会话 id）一律拒 */
export async function assetGrant(params, assets) {
  if (!params || typeof params !== 'object' || typeof params.by !== 'string' || !params.by) fail('这个操作只能在自媒体助手面板里由用户点击完成')
  const { action } = params
  if (action === 'remove') { if (typeof params.id !== 'string' || !params.id) fail('缺少素材 id'); return assets.remove(params.id) }
  if (action === 'update') { if (typeof params.id !== 'string' || !params.id) fail('缺少素材 id'); return { asset: await assets.update(params.id, { tags: params.tags, note: params.note }) } }
  fail('未知操作：' + String(action))
}

/** media 里的 `asset:<id>` 解析成素材文件夹内的绝对路径；其余原样。解析不到抛人话 */
export async function resolveMediaRefs(media, assets) {
  if (!Array.isArray(media)) return media
  const out = []
  for (const m of media) {
    if (typeof m === 'string' && /^\s*asset:/i.test(m)) {
      const id = m.replace(/^\s*asset:/i, '').trim()
      const abs = await assets.resolve(id)
      if (!abs) fail(`素材 ${id} 不在素材库里（已移出或编号不对，或还没选素材文件夹）`)
      out.push(abs)
    } else out.push(m)
  }
  return out
}
