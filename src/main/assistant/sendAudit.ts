// 代发审计：每次结算追加一行 jsonl（userData/assistant-send-audit.jsonl）。只记长度与哈希，不记正文（第 3 份 Ruling 6）。
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

export interface SendAuditEntry { at: number; chatKey: string; code: string; node: string; len: number; hash: string; outcome: string }

export const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 12)

export function appendSendAudit(file: string, e: SendAuditEntry): void {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, JSON.stringify(e) + '\n', 'utf8') } catch { /* 留痕失败不拦代发 */ }
}
