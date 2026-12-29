// 插件指引：清单声明 `guides: [{id, when}]`，包里 `guides/<id>/SKILL.md`（`---` 头 name / description）+ `guides/<id>/references/<ref>.md`。
// AI 用宿主挂在该插件 shim 上的虚拟工具 `plugin_guide` 按需读（不进宿主工具表，见 pluginHost.pluginRpcFromShim）。
// 零 electron，`node --test` 裸跑；只读、不联网、不写盘。
// 安全：清单声明就是白名单（磁盘上有、没声明的目录不给读）；id / ref 只认小写字母数字连字符；
// guides 目录、指引目录、references 目录、文件任何一层是符号链接都拒绝；单次最多 GUIDE_MAX 字。
import fs from 'node:fs'
import path from 'node:path'
import type { PluginGuideDecl } from '../../shared/types.ts'

export const GUIDE_MAX = 6000
export const GUIDE_TOOL = 'plugin_guide'
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/

export type GuideListItem = { id: string; when: string; description: string; refs: string[]; missing: boolean }
export type GuideRead = { ok: true; id: string; ref?: string; text: string; truncated: boolean } | { ok: false; error: string }

/** 路径上这一层存在且不是符号链接：返回 lstat；不存在返回 null；是符号链接抛错（上层转成拒绝） */
function plain(p: string): fs.Stats | null {
  let st: fs.Stats
  try { st = fs.lstatSync(p) } catch { return null }
  if (st.isSymbolicLink()) throw new Error('指引目录里有符号链接，已拒绝')
  return st
}
/** guides/<id>[/references[/<ref>.md]] 逐层校验后的真实路径；任何一层不对返回 null */
function resolve(root: string, id: string, ...rest: string[]): string | null {
  let cur = root
  for (const seg of ['guides', id, ...rest]) {
    cur = path.join(cur, seg)
    if (!plain(cur)) return null
  }
  return cur
}
function frontmatter(text: string): { meta: Record<string, string>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (!m) return { meta: {}, body: text }
  const meta: Record<string, string> = {}
  for (const line of m[1].split(/\r?\n/)) { const i = line.indexOf(':'); if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim() }
  return { meta, body: text.slice(m[0].length) }
}
function cut(text: string): { text: string; truncated: boolean } {
  const chars = [...text]
  return chars.length > GUIDE_MAX ? { text: chars.slice(0, GUIDE_MAX).join(''), truncated: true } : { text, truncated: false }
}
function refsOf(root: string, id: string): string[] {
  try {
    const dir = resolve(root, id, 'references')
    if (!dir) return []
    return fs.readdirSync(dir).filter((n) => n.endsWith('.md') && NAME.test(n.slice(0, -3))).map((n) => n.slice(0, -3)).sort()
  } catch { return [] }
}

export function listGuides(root: string, declared: readonly PluginGuideDecl[]): { guides: GuideListItem[] } {
  return {
    guides: declared.map((d) => {
      try {
        const file = resolve(root, d.id, 'SKILL.md')
        if (!file) return { id: d.id, when: d.when, description: '', refs: [], missing: true }
        return { id: d.id, when: d.when, description: frontmatter(fs.readFileSync(file, 'utf8')).meta.description ?? '', refs: refsOf(root, d.id), missing: false }
      } catch { return { id: d.id, when: d.when, description: '', refs: [], missing: true } }
    })
  }
}

export function readGuide(root: string, declared: readonly PluginGuideDecl[], args: { id?: unknown; ref?: unknown }): GuideRead {
  try {
    if (typeof args.id !== 'string' || !NAME.test(args.id)) return { ok: false, error: 'id 无效：不带 id 调用可以看有哪些指引' }
    if (args.ref !== undefined && (typeof args.ref !== 'string' || !NAME.test(args.ref))) return { ok: false, error: 'ref 无效：用不带 ref 读到的列表里的名字' }
    if (!declared.some((d) => d.id === args.id)) return { ok: false, error: `没有这条指引：${args.id}；不带 id 调用可以看有哪些` }
    const file = args.ref === undefined ? resolve(root, args.id, 'SKILL.md') : resolve(root, args.id, 'references', `${args.ref}.md`)
    if (!file || !fs.statSync(file).isFile()) return { ok: false, error: `没有这条指引：${args.id}${args.ref ? '/' + args.ref : ''}；不带 id 调用可以看有哪些` }
    const raw = fs.readFileSync(file, 'utf8')
    const { text, truncated } = cut((args.ref === undefined ? frontmatter(raw).body : raw).trim())
    return { ok: true, id: args.id, ...(args.ref !== undefined ? { ref: args.ref as string } : {}), text, truncated }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** 虚拟工具定义（给 tools/list）。描述是发给 AI 的，保持中文。 */
export function guideToolDef(): { name: string; description: string; inputSchema: { type: 'object'; properties: Record<string, unknown>; required: string[]; additionalProperties: false } } { // i18n-allow: 发给 AI 的工具描述
  return {
    name: GUIDE_TOOL,
    description: '读本插件的方法说明（按需读，不用一次读完）。不带 id：列出有哪些指引、什么时候读、可读的细则 refs；带 id：读那一条正文；再带 ref：读它下面的某份细则。只读、不联网。', // i18n-allow: 发给 AI 的工具描述
    inputSchema: { type: 'object', properties: { id: { type: 'string', maxLength: 40 }, ref: { type: 'string', maxLength: 40 } }, required: [], additionalProperties: false }
  }
}

type ToolResult = { content: { type: 'text'; text: string }[]; structuredContent?: unknown; isError?: boolean }
const failResult = (error: string): ToolResult => ({ content: [{ type: 'text', text: error }], isError: true })

/** `plugin_guide` 的调用：不带 id 列目录，带 id 读正文，再带 ref 读细则。多余字段拒绝（同插件工具的 additionalProperties:false）。 */
function guideCall(root: string, declared: readonly PluginGuideDecl[], rawArgs: unknown): ToolResult { // i18n-allow: 回给 AI 的文字
  const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? (rawArgs as Record<string, unknown>) : {}
  if (Object.keys(args).some((k) => k !== 'id' && k !== 'ref')) return failResult('参数含未授权字段：只能带 id / ref')
  if (args.id === undefined && args.ref === undefined) {
    const { guides } = listGuides(root, declared)
    const text = guides.map((g) => `- ${g.id}：${g.when}${g.description ? `（${g.description}）` : ''}${g.missing ? ' [包里缺这份文件]' : ''}${g.refs.length ? `；细则 refs：${g.refs.join('、')}` : ''}`).join('\n')
    return { content: [{ type: 'text', text: text || '这个插件没有方法说明' }], structuredContent: { guides } }
  }
  const r = readGuide(root, declared, args)
  if (!r.ok) return failResult(r.error)
  return { content: [{ type: 'text', text: r.truncated ? `${r.text}\n\n（已截断到 ${GUIDE_MAX} 字；要看后面的内容请读它下面的细则 refs）` : r.text }], structuredContent: { id: r.id, ...(r.ref !== undefined ? { ref: r.ref } : {}), text: r.text, truncated: r.truncated } }
}

/** pluginRpcFromShim 只调这一个函数：返回 undefined = 不归指引管，照走插件自己的路。
 *  声明了 guides 且插件自己没有同名工具时：`tools/list` 追加 plugin_guide；`tools/call` 截获 plugin_guide（在付费闸门之前，不进插件进程）。 */
export function guideShim(info: { root: string; guides?: readonly PluginGuideDecl[] }, tools: readonly { name?: unknown }[], method: string, params: Record<string, unknown>): unknown | undefined {
  if (!info.guides?.length || tools.some((t) => t?.name === GUIDE_TOOL)) return undefined
  if (method === 'tools/list') return { tools: [...tools, guideToolDef()] }
  if (method === 'tools/call' && params.name === GUIDE_TOOL) return guideCall(info.root, info.guides, params.arguments)
  return undefined
}
