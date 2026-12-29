// 手机上看这段对话的资产（2026-12-23）：和电脑右侧「资产」同一份数据（conversationAssetStore），只读。
// 手机不可信：它给项目 + 会话 / 节点 id，归属三元组由渲染层推；列表里只有名字、文件夹和句柄，没有路径、没有回执。
// 句柄 = 电脑内存里「这台设备可以打开这一个」的凭据，打开时照电脑的规矩整套再查一遍（归档、工作树、守卫、凭证文件）。零 electron。
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { assetCategory, type AssetFilter } from '../../shared/conversationShelf.ts'
import type { AssetItem, AssetPage, AssetRef, AssetResult, AssetScope, PlacedFile } from '../../shared/assetTransfer.ts'
import { previewOf } from '../../shared/filePreview.ts'
import type { CrewArchive, CrewFileRef } from '../../shared/shelfCrew.ts'
import type { OutputKind } from '../../shared/turnOutput.ts'
import { outputKindOf } from '../../shared/turnOutputOps.ts'

/** desk = 手机上开不了，去电脑看；blocked = 凭证类文件，不给手机 */
export type PhoneOpen = 'image' | 'video' | 'audio' | 'html' | 'pdf' | 'doc' | 'desk' | 'blocked'
export interface PhoneAsset { id: string; title: string; where?: string; tree?: string; kind: OutputKind; maybe?: true; open: PhoneOpen; h?: string }
/** 协作成员交上来的 */
export interface PhoneCrewAsset extends PhoneAsset { by: string }
export type HandleTarget = { kind: 'asset'; ref: AssetRef } | { kind: 'crew'; scope: AssetScope; ref: CrewFileRef }

const TTL = 10 * 60_000, MAX = 512
export interface Handles {
  issue(deviceId: string, target: HandleTarget): string
  find(h: string, deviceId: string): HandleTarget | 'none' | 'expired'
  size(): number
}
/** 同一台设备反复列同一个文件给同一个句柄（顺带续期）：手机按地址缓存图片，句柄一换就全白缓存了 */
export function createHandles(now: () => number = Date.now): Handles {
  const rows = new Map<string, { deviceId: string; key: string; target: HandleTarget; until: number }>(), byKey = new Map<string, string>()
  return {
    issue(deviceId, target) {
      const key = JSON.stringify([deviceId, target]), had = byKey.get(key), h = had ?? randomBytes(16).toString('hex')
      rows.delete(h)
      rows.set(h, { deviceId, key, target, until: now() + TTL })
      byKey.set(key, h)
      while (rows.size > MAX) {
        const [old, r] = rows.entries().next().value!
        rows.delete(old)
        byKey.delete(r.key)
      }
      return h
    },
    find(h, deviceId) {
      const r = rows.get(h)
      if (!r || r.deviceId !== deviceId) return 'none'
      return r.until < now() ? 'expired' : r.target
    },
    size: () => rows.size
  }
}

export interface ChatAssetsDeps {
  /** 渲染层按画布上真有的节点回；不在这个项目里 = null */
  scope(args: { projectId: string; nodeId?: string; sessionId?: string }): Promise<AssetScope | null>
  store: {
    catalog(s: AssetScope, offset?: number, filter?: AssetFilter): Promise<AssetResult<AssetPage>>
    resolve(pid: string, r: AssetRef, cached?: boolean): Promise<AssetResult<PlacedFile>>
    crew(s: AssetScope): Promise<AssetResult<CrewArchive>>
    crewFile(s: AssetScope, r: CrewFileRef): Promise<AssetResult<{ path: string }>>
  }
  /** 凭证类文件（phoneRefuse）：true = 不给手机 */
  refuse(file: string): boolean
  handles: Handles
  deviceId: string
}

/** 手机用什么打开它。Office、压缩包、3D 手机上还开不了。老 App 不认得 pdf，会当成「到电脑看」 */
export function phoneOpenOf(file: string): Exclude<PhoneOpen, 'blocked'> {
  const v = previewOf(file).viewer
  if (v === 'image' || v === 'video' || v === 'audio' || v === 'html' || v === 'pdf') return v
  return v === 'md' || v === 'text' ? 'doc' : 'desk'
}

const FILTERS: readonly string[] = ['all', 'docs', 'web', 'media']
const str = (v: unknown): v is string => typeof v === 'string' && !!v && v.length <= 200

/** 哪段对话：项目 + 节点 / 会话。缺了、不是短字符串 = null */
export function chatScopeArgs({ projectId, nodeId, sessionId }: Record<string, unknown>): { projectId: string; nodeId?: string; sessionId?: string } | null {
  if (!str(projectId) || (!str(nodeId) && !str(sessionId))) return null
  return { projectId, ...(str(nodeId) ? { nodeId } : {}), ...(str(sessionId) ? { sessionId } : {}) }
}

export async function listChatAssets(args: Record<string, unknown>, d: ChatAssetsDeps): Promise<{ code: number; body: unknown }> {
  const { filter = 'all', offset = 0 } = args, a = chatScopeArgs(args)
  if (!a || !FILTERS.includes(filter as string) || !Number.isSafeInteger(offset) || (offset as number) < 0)
    return { code: 400, body: { error: 'bad-args' } }
  const scope = await d.scope(a)
  if (!scope) return { code: 404, body: { error: 'not-in-frame' } }
  const want = filter as AssetFilter, from = offset as number
  const [page, archive] = await Promise.all([d.store.catalog(scope, from, want), from === 0 ? d.store.crew(scope) : null])
  if (!page.ok && page.reason === 'unavailable') return { code: 503, body: { error: 'unavailable' } }
  // 刚新建还没说过话的对话没有归档（missing）、项目 Bot 的对话不走这份归档（scope）：都是「还没有东西」，不是出错
  const value: AssetPage = page.ok ? page.value : { items: [], total: 0, maybe: 0, gone: 0, outside: 0 }
  const seen = new Set<string>()
  const items = await Promise.all(value.items.map(async (it): Promise<PhoneAsset> => {
    const base = shown(it)
    if (!it.ref) return { ...base, open: 'desk' }
    const r = await d.store.resolve(scope.projectId, it.ref, true)
    if (!r.ok) return { ...base, open: 'desk' }
    seen.add(r.value.path)
    return { ...base, ...access(r.value.path, { kind: 'asset', ref: it.ref }, d) }
  }))
  return {
    code: 200,
    body: {
      data: {
        items, total: value.total, maybe: value.maybe, gone: value.gone, outside: value.outside,
        ...(archive ? { crew: archive.ok ? await delivered(scope, archive.value, want, seen, d) : [] } : {})
      }
    }
  }
}

const shown = (it: AssetItem): Omit<PhoneAsset, 'open'> => ({
  id: it.id, title: it.title, kind: it.kind,
  ...(it.where ? { where: it.where } : {}), ...(it.tree ? { tree: it.tree } : {}), ...(it.maybe ? { maybe: true as const } : {})
})
function access(file: string, target: HandleTarget, d: ChatAssetsDeps): { open: PhoneOpen; h?: string } {
  if (d.refuse(file)) return { open: 'blocked' }
  const open = phoneOpenOf(file)
  return open === 'desk' ? { open } : { open, h: d.handles.issue(d.deviceId, target) }
}
/** 成员交付的：同一个文件只列一次，对话自己那段（这一页）已有的不再列 */
async function delivered(scope: AssetScope, a: CrewArchive, want: AssetFilter, seen: Set<string>, d: ChatAssetsDeps): Promise<PhoneCrewAsset[]> {
  const out: PhoneCrewAsset[] = []
  for (const r of a.receipts)
    for (const [index, p] of (r.delivered?.paths ?? []).entries()) {
      const kind = outputKindOf(p)
      if (out.length >= 64 || (want !== 'all' && assetCategory(kind) !== want)) continue
      const ref: CrewFileRef = { batchId: r.batchId, role: r.role, index }
      const f = await d.store.crewFile(scope, ref)
      if (!f.ok || seen.has(f.value.path)) continue
      seen.add(f.value.path)
      out.push({ id: JSON.stringify([ref.batchId, ref.role, index]), title: path.basename(p), kind, by: r.role, ...access(f.value.path, { kind: 'crew', scope, ref }, d) })
    }
  return out
}

/** 用句柄打开：归属与路径当场再算一遍，列表之后文件可能被换掉、删掉、改成软链 */
export async function openHandle(h: unknown, deviceId: string, d: Pick<ChatAssetsDeps, 'store' | 'refuse' | 'handles'>): Promise<{ path: string; open: Exclude<PhoneOpen, 'blocked'> } | { code: number; error: string }> {
  const t = typeof h === 'string' ? d.handles.find(h, deviceId) : 'none'
  if (t === 'none') return { code: 404, error: 'not-found' }
  if (t === 'expired') return { code: 410, error: 'expired' }
  const r = t.kind === 'asset' ? await d.store.resolve(t.ref.projectId, t.ref, true) : await d.store.crewFile(t.scope, t.ref)
  if (!r.ok) return r.reason === 'missing' ? { code: 404, error: 'read-failed' } : { code: 403, error: 'out-of-bounds' }
  if (d.refuse(r.value.path)) return { code: 403, error: 'sensitive-file' }
  return { path: r.value.path, open: phoneOpenOf(r.value.path) }
}
