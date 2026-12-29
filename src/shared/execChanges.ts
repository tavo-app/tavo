// 一次工具调用改了哪些文件、怎么改的（2026-12-10，资产收录新文件 + 代码变更看 DIFF）。对话卡片、资产页、代码变更页同一份口径。
// 只读回执：编辑工具的入参 / 完成结果、终端命令的事后对比（exec.changes）。不猜命令行，不碰磁盘。
import { fileChangesOf, type FileChange } from './fileDiff.ts'
import { editPaths } from './editReceipts.ts'

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown): string => (typeof v === 'string' ? v : '')
/** 「整份写入」的回执写明是覆盖已有文件（Claude Write：has been updated；ACP：overwrote）。输出落盘会截断，这两句都在开头 */
const OVERWROTE = /\bhas been updated\b|\boverw(?:rote|ritten)\b/i

/** 「整份写入」按回执改正：覆盖已有文件是修改，不是新建。对话卡片与资产页共用 */
export const asWritten = (c: FileChange, output: string | undefined): FileChange =>
  c.op === 'add' && OVERWROTE.test((output ?? '').slice(0, 1200)) ? { ...c, op: 'update', whole: true } : c

/** 这次调用真正落地的改动。失败的、私密的、别的 MCP 服务的调用一律没有。 */
export function execChanges(e: unknown): FileChange[] {
  if (!obj(e) || e.state !== 'ok' || e.roomTaskPrivate || (obj(e.tool) && e.tool.server)) return []
  if (e.kind === 'terminal') return fileChangesOf(text(e.changes))
  if (e.kind !== 'edit') return []
  const output = text(e.output)
  const landed = new Set(Array.isArray(e.writePaths) ? e.writePaths.filter((p): p is string => typeof p === 'string') : editPaths(e))
  // Codex：开始时的 changes 只是打算，完成时的才算数；落盘后完成结果被截断、解析不了，就用开始那份里确实写成了的
  const done = output.startsWith('{') && output.includes('"file_change"') ? fileChangesOf(output) : []
  return (done.length ? done : fileChangesOf(text(e.detail)))
    .filter((c) => landed.has(c.path))
    .map((c) => asWritten(c, output))
}

/** 终端命令的改动随历史落盘的上限（字符）。超了从改动最多的文件起只留增减行数 */
export const MAX_SAVED_CHANGES = 48_000
/** 这些文件的内容不进历史，只留增减行数 */
const SECRET = /(?:^|[\\/])(?:\.env(?:\.[^\\/]*)?|\.npmrc|\.netrc|\.pgpass|id_(?:rsa|ed25519|ecdsa|dsa)|[^\\/]*\.(?:pem|key|p8|p12|pfx|jks|keystore|mobileprovision))$/i
const bare = (c: FileChange): FileChange => ({ ...c, lines: [], hidden: c.hidden + c.lines.length })

export function trimChanges(detail: string | undefined): string | undefined {
  const all = detail ? fileChangesOf(detail) : []
  if (!all.length) return undefined
  const files = all.map((c) => (SECRET.test(c.path) ? bare(c) : c))
  const sizes = files.map((c) => JSON.stringify(c).length)
  let total = sizes.reduce((a, b) => a + b, 0)
  for (const i of files.map((_, i) => i).sort((a, b) => sizes[b] - sizes[a])) {
    if (total <= MAX_SAVED_CHANGES) break
    files[i] = bare(files[i])
    total -= sizes[i] - JSON.stringify(files[i]).length
  }
  return JSON.stringify({ fileChanges: files })
}
