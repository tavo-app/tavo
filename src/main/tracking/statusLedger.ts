// 状态账的磁盘存储：写穿、原子写、坏文件改名留档。清洗规则在 shared/statusLedger.ts。
import { readFileSync, writeSync, openSync, fsyncSync, closeSync, renameSync, existsSync } from 'node:fs'
import { sanitizeMarks, type LedgerMarks } from '../../shared/statusLedger.ts'

export function createLedgerStore(file: string, now: () => number = Date.now) {
  let last: LedgerMarks | null = null
  let frozen = false
  const write = (marks: LedgerMarks): void => {
    try {
      const tmp = `${file}.tmp`
      // fsync 后再 rename：断电（「电脑重启」就是目标场景）时 APFS 不会留下空文件 / 半截文件
      const fd = openSync(tmp, 'w')
      try {
        writeSync(fd, JSON.stringify({ v: 1, marks }))
        fsyncSync(fd)
      } finally {
        closeSync(fd)
      }
      renameSync(tmp, file)
    } catch (e) {
      console.warn('[statusLedger] write failed', e)
    }
  }
  const quarantine = (): void => {
    try {
      renameSync(file, file.replace(/\.json$/, `.bad-${now()}.json`))
    } catch { /* 改名失败就算了，下次 put 会覆盖 */ }
  }
  return {
    read(): LedgerMarks {
      if (!existsSync(file)) return {}
      try {
        const j = JSON.parse(readFileSync(file, 'utf8')) as { v?: unknown; marks?: unknown }
        if (j?.v !== 1) throw new Error('unknown version')
        return sanitizeMarks(j.marks, now())
      } catch {
        quarantine()
        return {}
      }
    },
    put(marks: unknown): void {
      if (frozen) return // 退出流程已开始：进程陆续被杀，渲染层的信号会塌成空集合，不能让它写进账
      last = sanitizeMarks(marks, now())
      write(last)
    },
    flush(): void {
      if (last) write(last)
    },
    /** 刷盘并冻结：之后的 put 一律忽略 */
    freeze(): void {
      if (last) write(last)
      frozen = true
    }
  }
}
