import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

type Snapshot = { turns: unknown[]; [key: string]: unknown }

export const temporaryOf = (file: string): string => file + '.' + randomUUID() + '.tmp'

/** Only ever our own unique temporary file, never the committed snapshot. */
export function dropTemporary(temporary: string): void {
  if (fs.existsSync(temporary)) fs.unlinkSync(temporary)
}

/** 前半步：内容写进临时文件并落盘，不碰正式存档。写到一半失败就把临时文件收走再抛。 */
export function writeTemporarySnapshot(temporary: string, snapshot: Snapshot): boolean {
  if (!snapshot.turns.length) return false
  const data = JSON.stringify(snapshot)
  fs.mkdirSync(path.dirname(temporary), { recursive: true })
  let fd: number | undefined
  try {
    fd = fs.openSync(temporary, 'wx', 0o600)
    fs.writeFileSync(fd, data, 'utf8')
    fs.fsyncSync(fd)
    fs.closeSync(fd)
    fd = undefined
    return true
  } catch (e) {
    if (fd !== undefined) fs.closeSync(fd)
    dropTemporary(temporary)
    throw e
  }
}

/** Caller validates the history key and private root. Empty snapshots never delete history. */
export function writeHistorySnapshot(file: string, snapshot: Snapshot): boolean {
  const temporary = temporaryOf(file)
  if (!writeTemporarySnapshot(temporary, snapshot)) return false
  try {
    fs.renameSync(temporary, file)
    return true
  } finally {
    dropTemporary(temporary)
  }
}
