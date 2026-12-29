// 宿主代发交付（协作面板 P2 T24）：成员把结论写进了 findings.md，却忘了调 team_report 交付 ——
// 不兜底的话上级永远等不到交付，这批活就卡在「进行中」。
//
// 判据收紧（评审 · 成本：误判会把没做完的活当交付推给上级，还可能触发花钱的下游）：
//   · 这一轮真结束（不是中断、不是摆卡暂停）
//   · 任务还在 assigned / running（在等上级回话 waiting、已经交付过的都不代发）
//   · 没有待答的征询卡、没有还在跑的下级成员
//   · findings.md ≥120 字节，**且在最近一条协议消息之后改过**（被退回后旧结论还留着，不算重新交付）
// 代发的交付标 proxy，界面与给上级的原文都写明「宿主代发」；它不触发自动下游（P2b 的 handoffTo 只认模型自己的交付）。

import fs from 'node:fs'
import path from 'node:path'
import { findingsBytes, findingsRootOf } from './readOnlyFindings.ts'
import { DELIVER_SUMMARY_MAX, type TeamTask } from '../../shared/teamProtocol.ts'

export const PROXY_MIN_BYTES = 120

/** findings 正文 → 交付摘要：前三行有内容的（去掉 Markdown 标题符、列表符、HTML 注释），截到上限 */
export function summaryOf(text: string): string {
  const lines = text
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .map((l) => l.replace(/^\s*(#{1,6}\s+|[-*+]\s+|\d+\.\s+|>\s*)/, '').replace(/\*\*/g, '').trim())
    .filter((l) => l && !/^[-=*_]{3,}$/.test(l))
    .slice(0, 3)
  const s = lines.join('\n')
  return s.length > DELIVER_SUMMARY_MAX ? `${s.slice(0, DELIVER_SUMMARY_MAX - 1)}…` : s
}

export function proxyDeliverPayload(
  rec: { role?: string; cwd: string },
  task: TeamTask | undefined,
  opts: { pendingCard: boolean; liveChildren: number }
): { summary: string; paths: string[]; proxy: true } | null {
  if (!task || (task.state !== 'assigned' && task.state !== 'running')) return null
  if (opts.pendingCard || opts.liveChildren > 0 || !rec.role) return null
  const rel = path.join('.plans', rec.role, 'findings.md')
  const file = path.join(findingsRootOf(rec.cwd), rel)
  let st: fs.Stats
  try { st = fs.statSync(file) } catch { return null }
  // 大小不算宿主代存时加的文件头（readOnlyFindings.findingsBytes）
  if ((findingsBytes(file) ?? 0) < PROXY_MIN_BYTES || st.mtimeMs <= task.updatedAt) return null
  let text = ''
  try { text = fs.readFileSync(file, 'utf8') } catch { return null }
  const summary = summaryOf(text)
  return summary ? { summary, paths: [rel], proxy: true } : null
}
