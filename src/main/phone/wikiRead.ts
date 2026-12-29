import { sensitiveNameHint } from '../attachments/credentials.ts'
import type { WikiBase } from '../../shared/wikiBases.ts'
import { listNotes, nodeIndexIO, readManifest, type IndexIO } from '../wiki/indexer.ts'
import { wikiOpen, wikiRead, type WikiToolDeps } from '../wiki/tools.ts'

export const WIKI_ACTIONS: readonly string[] = ['wikiBases', 'wikiOpen', 'wikiRead', 'wikiSearch']

export interface PhoneWikiDeps {
  readBases(): WikiBase[]
  io?: IndexIO
  /** 凭证拦截（传笔记真实路径，true = 拒）。server.ts 接 fileRefuse.phoneRefuse */
  refuse(realPath: string): boolean
}

export interface PhoneWikiRes {
  code: number
  body: unknown
}

export const SEARCH_MAX = 50
const Q_MAX = 80
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/

const asObj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {})
const notFound: PhoneWikiRes = { code: 404, body: { error: 'not-found' } }
const bad: PhoneWikiRes = { code: 400, body: { error: 'bad-args' } }

function pick(deps: PhoneWikiDeps, args: Record<string, unknown>): WikiBase | null {
  const id = args.baseId
  if (typeof id !== 'string' || !ID_RE.test(id)) return null
  return deps.readBases().find((b) => b.id === id) ?? null
}

/** 工具结果的第一段文本；失败工具结果返回 null */
function textOf(r: { content: { type: 'text'; text: string }[]; isError?: boolean }): string | null {
  if (r.isError) return null
  return r.content[0]?.text ?? null
}

const stripRef = (ref: string, baseName: string): string => (ref.startsWith(baseName + ':') ? ref.slice(baseName.length + 1) : ref)

export async function handlePhoneWiki(action: string, rawArgs: unknown, deps: PhoneWikiDeps): Promise<PhoneWikiRes> {
  const args = asObj(rawArgs)
  const io = deps.io ?? nodeIndexIO
  const toolDeps: WikiToolDeps = { readBases: deps.readBases, io, refuse: deps.refuse }

  if (action === 'wikiBases') {
    const rows = await Promise.all(
      deps.readBases().map(async (b) => {
        let exists = true
        try { exists = (await io.stat(b.path)).isDirectory } catch { exists = false }
        return { id: b.id, name: b.name, kind: b.kind, description: b.description, exists }
      })
    )
    return { code: 200, body: { bases: rows } }
  }

  const base = pick(deps, args)
  if (!base) return args.baseId === undefined ? bad : notFound

  if (action === 'wikiOpen') {
    const folder = typeof args.folder === 'string' ? args.folder : ''
    if (folder.length > 400) return bad
    const text = textOf(await wikiOpen({ base: base.id, folder }, toolDeps))
    if (text === null) return notFound
    try {
      const d = JSON.parse(text) as { folder: string; subfolders: string[]; total: number; truncated?: boolean; notes: { ref: string; title: string; summary: string; tags: string[] }[] }
      const notes = d.notes
        .map((n) => ({ path: stripRef(n.ref, base.name), title: n.title, summary: n.summary, tags: n.tags }))
        .filter((n) => !sensitiveNameHint(n.path.split('/').pop() ?? ''))
      return { code: 200, body: { folder: d.folder, subfolders: d.subfolders, total: d.total, ...(d.truncated ? { truncated: true } : {}), notes } }
    } catch {
      return notFound
    }
  }

  if (action === 'wikiRead') {
    const p = typeof args.path === 'string' ? args.path : ''
    if (!p || p.length > 600) return bad
    const text = textOf(await wikiRead({ base: base.id, path: p }, toolDeps))
    if (text === null) return notFound
    try {
      const d = JSON.parse(text) as { ref: string; content: string; truncated?: boolean }
      return { code: 200, body: { path: stripRef(d.ref, base.name), content: d.content, ...(d.truncated ? { truncated: true } : {}) } }
    } catch {
      return notFound
    }
  }

  if (action === 'wikiSearch') {
    const q = typeof args.q === 'string' ? args.q.trim().slice(0, Q_MAX).toLowerCase() : ''
    if (!q) return bad
    const terms = q.split(/\s+/).filter(Boolean)
    try {
      const { files } = await listNotes(base.path, io)
      const manifest = await readManifest(base.path, io).catch(() => null)
      const hits: { path: string; title: string; summary: string }[] = []
      let truncated = false
      for (const f of files) {
        const name = f.rel.split('/').pop() ?? ''
        if (sensitiveNameHint(name)) continue
        const summary = manifest?.notes[f.rel]?.summary ?? ''
        const hay = (f.rel + ' ' + summary).toLowerCase()
        if (!terms.every((t) => hay.includes(t))) continue
        if (hits.length >= SEARCH_MAX) { truncated = true; break }
        hits.push({ path: f.rel, title: name.replace(/\.(md|markdown)$/i, ''), summary })
      }
      return { code: 200, body: { results: hits, ...(truncated ? { truncated: true } : {}) } }
    } catch {
      return notFound
    }
  }

  return bad
}
