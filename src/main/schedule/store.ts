// 定时任务权威记录的落盘：userData/schedules.json，**写入者只有主进程**。
// 原子写（临时文件 + fsync + rename），同 runtime/stateStore.ts；调用方给固定的 app 自有文件路径，
// 绝不接收渲染层给的路径，所以不走 guardPath（「一种持久化数据」那条规矩）。
//
// 读盘失败（损坏 / 被手改成不合法）：**不自动启用任何任务**——抛错，由主进程提示用户，
// 并把坏文件改名留底（schedules.json.bad-<时间>），不覆盖、不删除。

import fs from 'node:fs'
import crypto from 'node:crypto'
import { emptyState, parseState, type ScheduleStateFile } from './state.ts'

const MAX_BYTES = 8 * 1024 * 1024

export function createScheduleStore(guardedFile: () => string) {
  return {
    read(): ScheduleStateFile {
      const file = guardedFile()
      let text: string
      try {
        if (fs.statSync(file).size > MAX_BYTES) throw new Error('oversized')
        text = fs.readFileSync(file, 'utf8')
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return emptyState()
        throw new Error('定时任务记录不可读；为避免误运行，已停止调度') // i18n-allow: 主进程内部错误，调用方再走词典给用户看
      }
      try {
        return parseState(JSON.parse(text))
      } catch {
        try { fs.renameSync(file, file + '.bad-' + Date.now()) } catch { /* 留底失败也不影响报错 */ }
        throw new Error('定时任务记录损坏；已把坏文件改名留底，为避免误运行已停止调度') // i18n-allow: 同上
      }
    },
    write(state: ScheduleStateFile): void {
      const checked = parseState(JSON.parse(JSON.stringify(state))) // 写之前也过一遍，写不出自己读不回的东西
      const file = guardedFile()
      const temp = file + '.tmp-' + crypto.randomUUID()
      let fd: number | undefined
      try {
        fd = fs.openSync(temp, 'wx', 0o600)
        fs.writeFileSync(fd, JSON.stringify(checked))
        fs.fsyncSync(fd)
        fs.closeSync(fd)
        fd = undefined
        fs.renameSync(temp, file)
      } finally {
        if (fd !== undefined) fs.closeSync(fd)
        try { fs.unlinkSync(temp) } catch { /* 已经 rename 走了 */ }
      }
    }
  }
}
