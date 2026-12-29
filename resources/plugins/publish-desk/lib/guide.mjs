// 插件指引（原型）：方法说明不常驻上下文，AI 要用时再用 desk_guide 取。
// 格式照 Agent Skills：guides/<id>/SKILL.md（--- name / description ---）+ guides/<id>/references/<ref>.md。
// 将来宿主做通用机制时，这个目录可以原样搬走；这里只读、不联网、不写文件。
import fs from 'node:fs'
import path from 'node:path'
import { exact, fail } from './store.mjs'

export const GUIDE_MAX = 6000
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/

function plainFile(file) {
  let st
  try { st = fs.lstatSync(file) } catch { return false }
  if (st.isSymbolicLink()) fail('指引文件不能是符号链接', 'UNSAFE_PATH')
  return st.isFile()
}
/** 拆掉开头的 --- 元数据块，返回 { meta, body } */
function split(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (!m) return { meta: {}, body: text }
  const meta = {}
  for (const line of m[1].split(/\r?\n/)) { const i = line.indexOf(':'); if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim() }
  return { meta, body: text.slice(m[0].length) }
}
function cut(text) {
  const chars = [...text]
  return chars.length > GUIDE_MAX ? { text: chars.slice(0, GUIDE_MAX).join(''), truncated: true } : { text, truncated: false }
}

export function createGuides(root) {
  const skillOf = (id) => path.join(root, id, 'SKILL.md')
  function ids() {
    let names
    try { names = fs.readdirSync(root) } catch { return [] }
    return names.filter((n) => ID.test(n) && fs.existsSync(skillOf(n))).sort()
  }
  function refsOf(id) {
    try { return fs.readdirSync(path.join(root, id, 'references')).filter((n) => n.endsWith('.md') && ID.test(n.slice(0, -3))).map((n) => n.slice(0, -3)).sort() } catch { return [] }
  }
  function list() {
    return { guides: ids().map((id) => ({ id, description: split(fs.readFileSync(skillOf(id), 'utf8')).meta.description ?? '', refs: refsOf(id) })) }
  }
  function read(args) {
    if (typeof args.id !== 'string' || !ID.test(args.id)) fail('id 无效：先用 action=list 看有哪些指引')
    if (args.ref !== undefined && (typeof args.ref !== 'string' || !ID.test(args.ref))) fail('ref 无效：用 list 里列出的 refs 名字')
    const file = args.ref === undefined ? skillOf(args.id) : path.join(root, args.id, 'references', `${args.ref}.md`)
    if (!plainFile(file)) fail(`没有这条指引：${args.id}${args.ref ? '/' + args.ref : ''}；先用 action=list 看有哪些`, 'NOT_FOUND')
    const raw = fs.readFileSync(file, 'utf8')
    const { text, truncated } = cut(args.ref === undefined ? split(raw).body.trim() : raw.trim())
    return { id: args.id, ...(args.ref !== undefined ? { ref: args.ref } : {}), text, truncated }
  }
  return {
    call(args) {
      exact(args, ['action', 'id', 'ref'])
      if (args.action === 'list') { exact(args, ['action']); return list() }
      if (args.action === 'read') return read(args)
      fail('action 只能是 list / read')
    }
  }
}
