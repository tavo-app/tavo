// 同一段对话中途换 agent：能不能换、先后顺序、失败怎么退（spec 2026-12-21-agent-switch-design.md 第 5、8 节）。
//
// 唯一要守住的顺序：**新 agent 真的收到消息之前，旧会话一直在、且空闲**；交出的同一刻写存档 → 停旧的。
// 会话表、进程、存档都由 session.ts 注入，这里只有判断和顺序，node --test 直接跑。
import type { ChatEvent } from '../../shared/agentChat.ts'
import type { SwitchReason, SwitchResult } from '../../shared/agentSwitch.ts'
import { carriesHandoff, withHandoff } from './handoffPack.ts'
import { isSwitchCli, type SwitchCli } from '../../shared/agentRuns.ts'

export interface SwitchFacts {
  /** 开关开着，或这段对话已经换过（开关关了也得能换回去） */
  enabled: boolean
  /** 旧会话还在表里；没起会话（重启后的老对话）= null */
  live: { switching: boolean; turn: boolean; waiting: boolean; background: boolean; crewOut: boolean } | null
  /** 当前这家；认不出（新 agent / omp）不开放 */
  cli: string
  target: string
  /** 会话有归属（团队 / 助理 / Bot / 定时）、带角色、选了云机器 */
  owned: boolean
  role: boolean
  cloud: boolean
}
/** 现在能不能换；null = 能。界面也显示这个结果，但说了算的是这里 */
export function switchRefusal(f: SwitchFacts): SwitchReason | null {
  if (!f.enabled) return 'off'
  if (!isSwitchCli(f.cli) || !isSwitchCli(f.target) || f.owned) return 'kind'
  if (f.cli === f.target) return 'same'
  if (f.role) return 'role'
  if (f.cloud) return 'cloud'
  if (!f.live) return null
  if (f.live.switching) return 'switching'
  if (f.live.turn) return 'busy'
  if (f.live.waiting) return 'waiting'
  if (f.live.background) return 'background'
  return f.live.crewOut ? 'crew' : null
}

export interface SwitchIo<P> {
  facts(): SwitchFacts
  /** 上锁：手机发来的话照样入队但不放行；旧会话被关掉时调 abort */
  lock(abort: () => void): void
  unlock(): void
  /** 目标装了没、登了没、账号在不在。查不到就停，不改用默认账号 */
  available(): Promise<SwitchReason | null>
  /** 存档、交接内容、记录文件。做不成返回原因 */
  prepare(): Promise<P | SwitchReason>
  /** 起新会话并把消息送出去。真写出去的那一刻同步调 sent；之前失败调 failed */
  startNew(p: P, on: { sent(id: string): void; failed(message: string): void }): { ok: true; sessionId: string } | { ok: false; error: string }
  /** 写存档：旧的一条收尾、新的一条开头、交接记 pending */
  commit(p: P, id: string): boolean
  /** 把旧会话排着的话转给新会话，再停旧的 */
  handOver(id: string): void
  drop(id: string): void
  timeoutMs: number
}

export async function runSwitch<P extends object>(io: SwitchIo<P>): Promise<SwitchResult> {
  const no = (reason: SwitchReason, error?: string): SwitchResult => ({ ok: false, reason, ...(error ? { error } : {}) })
  const first = switchRefusal(io.facts())
  if (first) return no(first)
  let ended = false
  /** 检查目标、写记录都可能卡住（那家的命令不返回、磁盘挂起）：到点或页面没了就放手，别把对话一直锁着 */
  let leave: (r: 'closed' | 'timeout') => void = () => {}
  const left = new Promise<'closed' | 'timeout'>((r) => { leave = r })
  const deadline = setTimeout(() => leave('timeout'), io.timeoutMs)
  let cancel: () => void = () => { ended = true; leave('closed') }
  io.lock(() => cancel())
  /** 等的时候旧会话可能被关、又忙起来（后台任务醒了）：每次等完重新判 */
  const recheck = (): SwitchReason | null => {
    if (ended) return 'closed'
    const f = io.facts()
    return switchRefusal(f.live ? { ...f, live: { ...f.live, switching: false } } : f)
  }
  let handed = false
  try {
    const off = await Promise.race([io.available(), left]) ?? recheck()
    if (off) return no(off)
    const p = await Promise.race([io.prepare(), left])
    clearTimeout(deadline)
    const bad = typeof p === 'string' ? p : recheck()
    if (bad) return no(bad)
    return await new Promise<SwitchResult>((resolve) => {
      let settled = false
      let id: string | undefined
      const end = (r: SwitchResult, drop = !r.ok): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (drop && id) io.drop(id)
        resolve(r)
      }
      const timer = setTimeout(() => end(no('timeout')), io.timeoutMs)
      cancel = () => { ended = true; end(no('closed')) }
      const r = io.startNew(p as P, {
        sent: (newId) => {
          id = newId
          if (settled) { io.drop(newId); return }
          // 已经交出去了：写不进存档就不能算换成，停掉新的、留着旧的，如实说
          let saved = false
          try { saved = io.commit(p as P, newId) } catch { saved = false }
          if (!saved) { end(no('unsaved')); return }
          handed = true
          // 存档已经归新的了：收尾出错也不能退回去（退回去会把已接手的停掉）
          try { io.handOver(newId) } catch (e) { console.warn('[agent-switch] 收尾出错', e) }
          end({ ok: true, sessionId: newId })
        },
        failed: (message) => end(no('failed', message))
      })
      if (!r.ok) end(no('failed', r.error))
      else { id = r.sessionId; if (settled && !handed) io.drop(id) }
    })
  } catch (e) {
    return no('failed', e instanceof Error ? e.message : String(e))
  } finally {
    clearTimeout(deadline)
    if (!handed) io.unlock()
  }
}

/** 续接 id 在盘上找得到、CLI 却说接不上 */
const RESUME_GONE = /no conversation found|no rollout found|(?:session|thread|conversation|rollout)\b[^\n]{0,80}\b(?:not found|does not exist|missing)/i

export interface LiveHandoff {
  /** 拼到最终要写出去的那段文字上。`/命令` 不带 */
  wrap(message: string, max?: number): string
  see(e: ChatEvent): void
  pending(): boolean
}
/** 一个会话身上「还欠着的交接」：对方真的开口 / 动手才算送到，之前每次发话都带着 */
export function createLiveHandoff(d: {
  build(message: string, max?: number): string | null
  delivered(): void
  /** 续不上旧会话：改成整段交接 */
  resumeGone(): void
}): LiveHandoff {
  let done = false, carried = false, said = false
  const finish = (): void => { done = true; d.delivered() }
  return {
    wrap(message, max) {
      if (done || !carriesHandoff(message)) return message
      const text = d.build(message, max)
      if (!text) return message
      carried = true; said = false
      return withHandoff(message, text)
    },
    see(e) {
      if (done) return
      // 续不上旧会话。要放在 carried 判断之前：进程带非零码退出时，先来的是一条补出来的 turn.done（它把 carried 落下），报错在后
      if (e.k === 'error' && e.fatal) { carried = false; if (RESUME_GONE.test(e.message + '\n' + (e.failure?.detail ?? ''))) d.resumeGone(); return }
      // 没带着交接的那几轮（/命令）说了话不算送到
      if (!carried) return
      if ((e.k === 'text.delta' && e.text) || e.k === 'exec.start') finish()
      else if (e.k === 'text.done' && e.text.trim()) said = true
      else if (e.k === 'turn.done') { if (said && !e.interrupted) finish(); else carried = false }
    },
    pending: () => !done
  }
}

/** 换过之后旧会话 id → 新会话 id。手机正开着那段对话时手里还是旧 id，下一次请求就跟到新的这家 */
const movedTo = new Map<string, string>()
export const sessionMoved = (from: string, to: string): void => { movedTo.set(from, to) }
export function currentSessionId(id: string): string {
  let cur = id
  for (let i = 0, next = movedTo.get(cur); next && i < 64; i++, next = movedTo.get(cur)) cur = next
  return cur
}
