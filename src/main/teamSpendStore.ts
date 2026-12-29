// 团队成员的累计花费账（协作面板 P3 T34）：`<项目>/.plans/team-spend.json`，每个会话记它报过的最高花费。
//
// 为什么不能在渲染层现加：快照里只有还在的会话，换手（先停旧的）、全部叫停、重启之后已用会掉回去甚至归零，
// 而「提醒过到哪一档」是落盘的 —— 界面显示 0%、档位停在用完，之后再也不提醒（P3 评审 · 阻塞）。
// 这里只增不减：一个会话的花费按它报过的最大值记，会话没了记录还在。预算从设的那一刻起算：
// 渲染层在设预算时记下当时的累计作基数（Frame.teamBudgetBase），已用 = 累计 − 基数。
//
// 写盘：按项目合并到内存，变了才写（一轮结束一次）；坏文件当空。

import fs from 'node:fs'
import path from 'node:path'

interface Book { sessions: Record<string, number> }
const books = new Map<string, Book>()

const fileOf = (project: string): string => path.join(project, '.plans', 'team-spend.json')

function load(project: string): Book {
  const key = path.resolve(project)
  const hit = books.get(key)
  if (hit) return hit
  let book: Book = { sessions: {} }
  try {
    const raw = JSON.parse(fs.readFileSync(fileOf(key), 'utf8')) as { sessions?: Record<string, unknown> }
    for (const [id, v] of Object.entries(raw.sessions ?? {})) if (typeof v === 'number' && Number.isFinite(v) && v >= 0) book.sessions[id] = v
  } catch { book = { sessions: {} } }
  books.set(key, book)
  return book
}

/** 记一个会话此刻的累计花费（只增不减）。返回这个项目的总累计 */
export function noteTeamSpend(project: string, sessionId: string, usd: number | undefined): number {
  const book = load(project)
  if (typeof usd === 'number' && Number.isFinite(usd) && usd > (book.sessions[sessionId] ?? 0)) {
    book.sessions[sessionId] = Math.round(usd * 10000) / 10000
    try {
      fs.mkdirSync(path.dirname(fileOf(project)), { recursive: true })
      fs.writeFileSync(fileOf(project), JSON.stringify({ v: 1, sessions: book.sessions }) + '\n')
    } catch (e) { console.error('[team] 花费账写入失败', e) }
  }
  return teamSpendTotal(project)
}

export function teamSpendTotal(project: string): number {
  return Math.round(Object.values(load(project).sessions).reduce((s, v) => s + v, 0) * 100) / 100
}

export function _resetSpendCache(): void { books.clear() }
