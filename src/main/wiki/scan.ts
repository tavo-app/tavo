// 扫一遍全库的笔记，产出图谱和体检共用的原始信息。
//
// 抽出来的关键理由：图谱和体检**必须看同一份数据**。分头各扫各的时候，
// 图谱说某页是孤儿、体检说它有反链，这种自相矛盾最消耗信任。
import fs from 'fs'
import path from 'path'

import { parseNote } from './obsidianScan.ts'
import { walkNotes } from './walk.ts'

/** 一篇笔记的原始信息：给图谱和体检共用，只扫一遍盘 */
export interface NoteInfo {
  rel: string
  title: string
  summary: string
  tags: string[]
  links: string[]
  /** ![[x]] 嵌入目标（不含在 links 里）；旧调用方可忽略 */
  embeds?: string[]
  /** front-matter 的 aliases / alias */
  aliases?: string[]
  /** 正文里的 #标签（tags 仍只含 front-matter 标签，语义不变） */
  inlineTags?: string[]
  mtime: number
  /** 去掉 front-matter 后的正文字数（按字符不按字节：中文一个字三字节，
   *  用字节判「太薄」会把正常长度的中文笔记全误报） */
  bodyChars: number
}

export function scanNotes(root: string): NoteInfo[] {
  const out: NoteInfo[] = []
  for (const rel of walkNotes(root)) {
    let text = ''
    let mtime = 0
    try {
      const full = path.join(root, rel)
      text = fs.readFileSync(full, 'utf8')
      mtime = fs.statSync(full).mtimeMs
    } catch {
      continue
    }
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
    const parsed = parseNote(text)
    // links 沿用旧语义：普通链接目标的 basename；嵌入单独放 embeds，不算笔记链接
    const links = parsed.links.filter((l) => !l.embed).map((l) => path.basename(l.target))
    const embeds = parsed.links.filter((l) => l.embed).map((l) => l.target)
    const body = fm ? text.slice(fm[0].length) : text
    out.push({
      rel,
      title: path.basename(rel, path.extname(rel)),
      summary: parsed.summary,
      tags: parsed.frontTags,
      links,
      embeds,
      aliases: parsed.aliases,
      inlineTags: parsed.inlineTags,
      mtime,
      bodyChars: body.replace(/\s/g, '').length
    })
  }
  return out
}

