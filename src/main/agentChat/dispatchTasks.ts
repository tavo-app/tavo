// 交给另一段对话去做的活：存盘、按对话取、挂到会话上（spec 2026-12-21-dispatch-to-chat-design.md）。
//
// 挂法：两头都是普通对话，用的是会话上现成的 `switched` 接口（发出前包一层 wrap、看得见每个事件 see），session.ts 不用改。
//   · 对方那段：第一条带上背景，直到它真开口；之后看事件推进状态，记下结果
//   · 原对话：用户下一次说话时把结果带上，真说出话了才算带过。**从不主动叫醒它** —— 那会替用户花一轮
// 会话表、存档由 dispatchPane.ts 接进来，这里不引 electron，node --test 直接跑。
import fs from 'node:fs'
import path from 'node:path'
import type { ChatEvent } from '../../shared/agentChat.ts'
import { afterRestart, freshTurn, isOpen, keepRecent, parseDispatch, resultNote, seeDispatch, untold, type DispatchTask } from '../../shared/dispatchTask.ts'
import { composeAttachmentPayload } from '../../shared/attachments.ts'
import { keepBadCopy, readJsonFile, writeFileAtomic } from '../atomicFile.ts'
import { carriesHandoff, clean, withHandoff } from './handoffPack.ts'
import { createLiveHandoff } from './switchAgent.ts'

export interface SessionLink { wrap(message: string, max?: number): string; see(e: ChatEvent): void; identity(id: string): void; pending(): boolean }

export interface DispatchTasks {
  of(from: string): DispatchTask[]
  byChild(child: string): DispatchTask | undefined
  get(id: string): DispatchTask | undefined
  put(t: DispatchTask): void
  drop(id: string): void
  /** 应用正在退出：之后的停下都是退出弄停的，不记成用户停的。盘上留着「在做」，下次打开就是「没做完」 */
  freeze(): void
  /** build：对方那段对话第一条带什么；dead：会话已经被停掉、后面的事件是收尾噪音 */
  link(key: string, base: SessionLink | undefined, d: { build(t: DispatchTask, max?: number): string | null; dead(): boolean; settled?(t: DispatchTask): void }): SessionLink
}

export function createDispatchTasks(o: { file: () => string; changed(from: string): void; log(line: string): void }): DispatchTasks {
  let all: DispatchTask[] | null = null
  const load = (): DispatchTask[] => {
    if (all) return all
    const r = readJsonFile(o.file(), (v): v is { tasks: unknown[] } => Array.isArray((v as { tasks?: unknown } | null)?.tasks))
    if (r.state === 'bad') { keepBadCopy(o.file()); o.log(`派活记录读不懂（${r.why}），先留一份再从空的开始`) }
    all = r.state === 'ok' ? r.value.tasks.map(parseDispatch).filter((t): t is DispatchTask => !!t).map(afterRestart) : []
    return all
  }
  let frozen = false
  const save = (next: DispatchTask[], from: string): void => {
    if (frozen) return
    all = keepRecent(next)
    try {
      fs.mkdirSync(path.dirname(o.file()), { recursive: true })
      writeFileAtomic(o.file(), JSON.stringify({ version: 1, tasks: all }))
    } catch (e) { o.log(`派活记录没写进磁盘：${e instanceof Error ? e.message : String(e)}`) } // 内存里那份照用，这次运行不受影响
    o.changed(from)
  }
  const self: DispatchTasks = {
    of: (from) => load().filter((t) => t.from === from),
    byChild: (child) => load().find((t) => t.child === child),
    get: (id) => load().find((t) => t.id === id),
    put(t) {
      const cur = load(), i = cur.findIndex((x) => x.id === t.id)
      if (i >= 0 && cur[i] === t) return
      save(i < 0 ? [...cur, t] : cur.map((x, n) => (n === i ? t : x)), t.from)
    },
    drop(id) { const t = self.get(id); if (t) save(load().filter((x) => x.id !== id), t.from) },
    freeze() { frozen = true },
    link(key, base, d) {
      const mine = self.byChild(key)
      let turn = freshTurn()
      /** 这一轮最后一段回复。会话上的 lastReplyText 只给团队成员记，这里自己记 */
      let reply = '', open = ''
      const background = mine && !mine.handed ? createLiveHandoff({
        build: (_m, max) => { const t = self.get(mine.id); return t ? d.build(t, max) : null },
        delivered: () => { const t = self.get(mine.id); if (t) self.put({ ...t, handed: true, message: undefined }) },
        resumeGone: () => undefined
      }) : null
      /** 正随这一条带出去的结果 */
      let carried: DispatchTask[] = []
      let said = false
      const told = (): void => {
        for (const c of carried) { const t = self.get(c.id); if (t && t.result === c.result && !isOpen(t)) self.put({ ...t, told: true }) } // 带出去的工夫又有了新结果：留到下一条
        carried = []
      }
      return {
        wrap(message, max) {
          let out = message
          if (carriesHandoff(message)) {
            const due = untold(load(), key), note = due.length ? clean(resultNote(due)) : ''
            carried = note && (max === undefined || note.length < max / 2) ? due : []
            said = false
            if (carried.length) out = withHandoff(out, note)
          }
          const room = max === undefined ? undefined : Math.max(0, max - (out.length - message.length))
          if (background?.pending()) {
            const files = self.get(mine!.id)?.files
            out = background.wrap(files?.length ? composeAttachmentPayload(out, files.map((p) => ({ path: p }))) : out, room)
          }
          return base ? base.wrap(out, room) : out
        },
        see(e) {
          base?.see(e)
          if (d.dead()) { // 正被停掉：收尾报的错是噪音，只认「这一轮停下了」
            const t = mine && self.get(mine.id)
            if (t && e.k === 'turn.done' && !e.pausedForCard && isOpen(t)) self.put({ ...t, state: 'stopped', error: undefined })
            return
          }
          background?.see(e)
          if (carried.length) {
            if ((e.k === 'text.delta' && e.text) || e.k === 'exec.start') told()
            else if (e.k === 'text.done' && e.text.trim()) said = true
            else if (e.k === 'error' && (e.fatal || e.failure)) carried = []
            else if (e.k === 'turn.done') { if (said && !e.interrupted) told(); else carried = [] }
          }
          if (!mine) return
          if (e.k === 'turn.start') reply = open = ''
          else if (e.k === 'text.delta') open += e.text
          else if (e.k === 'text.done') { reply = e.text.trim() || open; open = '' }
          const t = self.get(mine.id)
          if (t) self.put(seeDispatch(t, turn, e, open.trim() || reply))
          if (e.k === 'turn.done' && t) { const now = self.get(t.id); if (now && !isOpen(now)) d.settled?.(now) }
          if (e.k === 'turn.done') turn = { ...freshTurn(), ...(turn.said ? { said: true } : {}) }
        },
        identity: (id) => base?.identity(id),
        pending: () => (base?.pending() ?? false) || (background?.pending() ?? false)
      }
    }
  }
  return self
}
