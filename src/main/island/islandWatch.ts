import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import os from 'node:os'
import { HostLineDecoder } from './islandHostProtocol.ts'

/** 一行最多多长：侦测只发 {"v":1,"generation":…,"type":"visible"|"drag","value":true} 这两种 */
export const WATCH_FRAME_LIMIT = 512
/** 挂了之后隔多久重起：越挂越久，超出取最后一档 */
export const WATCH_RETRY_MS = [2000, 5000, 15000, 60000]
/** 连挂这么多次，本次运行放弃（退回只看焦点；原生宿主那边连挂也是放弃退回，同一个思路） */
export const WATCH_MAX_FAILURES = 5
/** 活过这么久再挂，失败计数清零：偶发一次不该累计到放弃 */
export const WATCH_STABLE_MS = 60_000

/** visible = 主程序在不在当前桌面上；drag = 用户在别处拖起 / 放下了文件（2026-12-21，岛据此探出来） */
export type WatchEvent = { type: 'visible' | 'drag'; value: boolean }

/** 解一行：这一代的 visible / drag 帧，其余一律 null（坏帧） */
export function decodeWatchEvent(line: string, generation: string): WatchEvent | null {
  if (Buffer.byteLength(line) > WATCH_FRAME_LIMIT) return null
  let m: unknown
  try { m = JSON.parse(line) } catch { return null }
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null
  const r = m as Record<string, unknown>
  if (r.v !== 1 || r.generation !== generation || (r.type !== 'visible' && r.type !== 'drag') || typeof r.value !== 'boolean') return null
  return { type: r.type, value: r.value }
}

/** 侦测进程里用得到的那几样（真进程是 ChildProcessWithoutNullStreams，单测给假进程） */
export interface WatchProcess {
  stdout: { on(event: 'data', fn: (chunk: Buffer) => void): unknown }
  stderr?: { on(event: 'data', fn: (chunk: Buffer) => void): unknown }
  stdin: { end(): void }
  on(event: 'exit' | 'error', fn: (...args: unknown[]) => void): unknown
  kill(signal?: NodeJS.Signals): boolean
}

export interface WatchOptions {
  /** IslandHost 可执行文件（和原生宿主同一个） */
  binary: string
  /** 值变了：true / false = 量到了；null = 量不到（进程挂了、停了、放弃了） */
  onChange: (visible: boolean | null) => void
  /** 用户在别的软件 / 桌面上拖起了文件（true）、松手了（false）。侦测进程没了会补一个 false，别让岛一直探着头 */
  onDrag?: (dragging: boolean) => void
  /** 连挂到上限、本次运行放弃时调一次（island.ts 记进灵动岛故障日志） */
  onGiveUp?: (reason: string) => void
  launch?: (generation: string) => WatchProcess
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

export interface IslandWatch {
  /** 最近一次量到的值；量不到是 null */
  current(): boolean | null
  /** 有没有一个侦测进程在跑（放弃 / 停了 / 退避中都是 false） */
  readonly running: boolean
  /** 停掉：关进程、取消排着的重起、退回 null。停了不能再起，要再起就新建一个 */
  stop(): void
}

export function createIslandWatch(o: WatchOptions): IslandWatch {
  const now = o.now ?? Date.now
  const setTimer = o.setTimer ?? ((fn: () => void, ms: number) => { const t = setTimeout(fn, ms); t.unref?.(); return t })
  const clearTimer = o.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>))
  // 宿主进程只带最小环境变量（同 islandNativeHost.ts）：它用不着别的，也别把用户 shell 里的东西带进去
  const launch = o.launch ?? ((generation: string): WatchProcess =>
    spawn(o.binary, ['--watch', String(process.pid), generation], { stdio: 'pipe', env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: os.homedir(), TMPDIR: os.tmpdir() } }))

  let value: boolean | null = null
  let dragging = false
  let stopped = false
  let failures = 0
  let child: WatchProcess | null = null
  let retry: unknown = null
  let startedAt = 0

  const set = (v: boolean | null): void => {
    if (v === value) return
    value = v
    o.onChange(v)
  }

  const setDrag = (v: boolean): void => {
    if (v === dragging) return
    dragging = v
    o.onDrag?.(v)
  }

  /** 这一代作废：退回 null，按失败次数退避重起，或放弃。只认当前这一代（旧一代的迟到事件不算） */
  function fail(reason: string, proc: WatchProcess | null): void {
    if (stopped || proc !== child) return
    child = null
    if (proc) { try { proc.kill('SIGKILL') } catch { /* 已经退了 */ } }
    set(null)
    setDrag(false)
    if (now() - startedAt >= WATCH_STABLE_MS) failures = 0
    failures++
    if (failures >= WATCH_MAX_FAILURES) { o.onGiveUp?.(reason); return }
    const wait = WATCH_RETRY_MS[Math.min(failures - 1, WATCH_RETRY_MS.length - 1)]
    retry = setTimer(() => { retry = null; start() }, wait)
  }

  function start(): void {
    if (stopped) return
    const generation = randomUUID()
    startedAt = now()
    let proc: WatchProcess
    // spawn 同步抛错（极少见）：没有进程可认；此刻 child 是 null，fail 认「当前这一代」正好对得上
    try { proc = launch(generation) } catch { child = null; fail('launch threw', null); return }
    child = proc
    const decoder = new HostLineDecoder((line) => {
      if (proc !== child) return
      const e = decodeWatchEvent(line, generation)
      if (e === null) { fail('invalid frame', proc); return }
      if (e.type === 'drag') setDrag(e.value)
      else set(e.value)
    }, WATCH_FRAME_LIMIT)
    proc.stdout.on('data', (chunk) => { try { decoder.push(chunk) } catch { fail('frame limit', proc) } })
    // 不回显宿主的诊断输出（同 islandNativeHost.ts）
    proc.stderr?.on('data', () => {})
    proc.on('error', () => fail('launch failed', proc))
    proc.on('exit', () => fail('exited', proc))
  }

  start()

  return {
    current: () => value,
    get running() { return child !== null },
    stop(): void {
      if (stopped) return
      stopped = true
      if (retry !== null) { clearTimer(retry); retry = null }
      const proc = child
      child = null
      if (proc) {
        try { proc.stdin.end() } catch { /* 管道已断 */ }
        try { proc.kill('SIGTERM') } catch { /* 已经退了 */ }
      }
      set(null)
      setDrag(false)
    }
  }
}
