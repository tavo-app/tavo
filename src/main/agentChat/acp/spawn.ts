// 起一个 ACP agent 进程、包成 transport 认识的 `AcpProcess` —— 和是哪一家 agent 无关的那一段
// （ACP 通用化 P0「拆」任务 7，从 `omp/launch.ts` 的 `openOmpProcess` 原样搬来，行为一字不改）。
//
// 这里只管「起」与「包」：起什么（bin / args / env / cwd）由各家的启动计划算好传进来
// （omp 是 `planOmpLaunch`），起之前 / 停之后要做的事（记启动参数、补 env、回收租约与令牌）走 hooks。
// 「为什么没起来」的分类（`setup`）不归这一层：这里只会因为 spawn 本身失败而返回 `setup: false`，
// 闸门没过的分类由调用方（`openOmpProcess`）在调这里之前决定。
//
// **零 electron、零 mcpBridge**：协议层要能在 `node --test` 下裸跑（`acp/electronFree.test.ts` 钉着）。
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'

import type { AcpProcess } from './transport.ts'

/** 起一个 ACP agent 要的一切。transport 只认这个结构，不认识它是怎么算出来的。 */
export interface AcpSpawnSpec {
  bin: string
  args: string[]
  env: Record<string, string>
  cwd: string
}

export interface AcpSpawnHooks {
  /** spawn 之前调，和 spawn 在**同一个 try** 里：它抛错也算没起来（先 `onStopped` 再 `ok: false`） */
  onLaunchArgs?(args: readonly string[]): void
  /** 交给 spawn 之前最后改一次 env（注入密钥令牌之类）；不给就用 `spec.env` 原样 */
  finalizeEnv?(env: Record<string, string>): NodeJS.ProcessEnv
  /** 进程停了，或压根没起来。**不保证只调一次**：`exit` 与 `error` 各挂一个独立的 once，
   *  `kill()` 自己先调一次、随后进程退出的 `exit` 再调一次 —— 调用方的回收要能重复调用。 */
  onStopped?(): void
  /** kill 时连子孙一起收（放出 Kimi 前补，MUST 11「关掉对话后它和它的子进程都没了」）：第三方 agent 用 detached 起后台命令（脱离进程组），
   *  只杀本体时它们会留到自己超时（Kimi 默认 600 秒、最多一天）。开了时 `kill()` 先同步按 `ps` 建树取这个 pid 的全部子孙（ps 用不了就按层 `pgrep -P`），
   *  杀本体后对子孙逐个发同样的信号。关会话前 `markClosing()` 另记一份：对方收到关会话后自己先退（kill 来不及或不会来），退出时对记下的、
   *  父进程仍是本体 / 1 / 记下那批的补 SIGTERM（2026-12-17）。第三方由 `genericProfile.ts` 开；omp 从引擎 19 起也开（`omp/launch.ts`，2026-12-17：`cmd &` 放到后台的命令是引擎的子进程，19 在 ACP 下不再自己收）。Windows 上不做（只杀本体） */
  reapDescendants?: boolean
}

/** 全表 `pid ppid` 一行一个（`/bin/ps -A -o pid=,ppid=`）。取不到回 null。
 *  **macOS 的 /bin/ps 是 setuid root**：进程在任何 Seatbelt 沙箱里（`sandbox-exec`，哪怕 policy 只有 `(allow default)`）都执行不了它，
 *  spawn 直接 EPERM（2026-12-17 实测：真机验收实例就套着 sandbox-exec，关对话 / 退出应用收不到 omp 的 `cmd &`，根因就是这里一直回 null）。
 *  所以取不到时由调用方退到 `pgrepChildren`（/usr/bin/pgrep 不是 setuid，沙箱里照样能用） */
function psTable(): string | null {
  try {
    return execFileSync('/bin/ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return null
  }
}

/** 父进程在 `parents` 里的那些 pid（`pgrep -P a,b,c`）。没有匹配时 pgrep 退出码 1，算空；别的失败回 null */
function pgrepChildren(parents: readonly number[]): number[] | null {
  if (!parents.length) return []
  try {
    const out = execFileSync('/usr/bin/pgrep', ['-P', parents.join(',')], { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] })
    return out.split('\n').map(Number).filter((p) => Number.isInteger(p) && p > 0)
  } catch (e) {
    return (e as { status?: number }).status === 1 ? [] : null
  }
}

/** 解析 `pid ppid` 表：pid → ppid */
function parseTable(text: string): Map<number, number> {
  const parent = new Map<number, number>()
  for (const line of text.split('\n')) {
    const [p, pp] = line.trim().split(/\s+/).map(Number)
    if (!Number.isInteger(p) || !Number.isInteger(pp) || p <= 0) continue
    parent.set(p, pp)
  }
  return parent
}

/** 这个 pid 的全部子孙（不含它自己），按 `ps -A -o pid=,ppid=` 建树；ps 用不了（沙箱里 EPERM，见 `psTable`）就按层 `pgrep -P` 往下找。
 *  都取不到（出错 / 超时）回 null，由调用方只杀本体。
 *  必须在本体死之前取：本体一死，子孙就被 launchd / init 收养，ppid 认不回来了（所以关会话前先 `markClosing()` 记一份，见下） */
export function descendantsOf(pid: number, table?: string): number[] | null {
  const text = table ?? psTable()
  const out: number[] = []
  const seen = new Set<number>([pid])
  if (text === null) {
    for (let level = [pid]; level.length; ) {
      const next = pgrepChildren(level)
      if (next === null) return null
      level = next.filter((k) => !seen.has(k))
      for (const k of level) seen.add(k)
      out.push(...level)
    }
    return out
  }
  const kids = new Map<number, number[]>()
  for (const [p, pp] of parseTable(text)) {
    const list = kids.get(pp)
    if (list) list.push(p)
    else kids.set(pp, [p])
  }
  for (let i = 0, todo = [pid]; i < todo.length; i++) {
    for (const k of kids.get(todo[i]) ?? []) {
      if (seen.has(k)) continue
      seen.add(k)
      out.push(k)
      todo.push(k)
    }
  }
  return out
}

/** 记下的 pid 里，此刻父进程仍在 `parents` 里的那些（防 pid 复用：记下之后它退了、号被别人用了，父进程对不上就不碰）。
 *  `parents` 一般是「本体 + 1（被 launchd / init 收养）+ 记下的那批自己」。取不到回 null（一个都不碰） */
export function stillOurs(pids: readonly number[], parents: ReadonlySet<number>, table?: string): number[] | null {
  if (!pids.length) return []
  const text = table ?? psTable()
  if (text !== null) {
    const parent = parseTable(text)
    return pids.filter((p) => parents.has(parent.get(p) ?? NaN))
  }
  const kids = pgrepChildren([...parents])
  if (kids === null) return null
  const set = new Set(kids)
  return pids.filter((p) => set.has(p))
}

/** 真正把进程起起来，并包成 transport 认识的那个最小形状。
 *
 *  **stdout 不交给 `wireProc()`**：那里的 data 回调走 `feed()` → `live.translator.push()`，
 *  而 ACP 的翻译器返回 `{events, reply}`，for-of 一个对象要么当场抛、要么静默产出垃圾，
 *  而且 `reply` 永远不写回去 —— `session/prompt` 挂死。所以这一层自己切行。 */
export function spawnAcpProcess(
  spec: AcpSpawnSpec,
  hooks: AcpSpawnHooks = {}
): { ok: true; proc: AcpProcess } | { ok: false; message: string; setup: false } {
  let child: ChildProcess
  try {
    hooks.onLaunchArgs?.(spec.args)
    child = spawn(spec.bin, spec.args, {
      cwd: spec.cwd,
      env: hooks.finalizeEnv ? hooks.finalizeEnv(spec.env) : spec.env,
      stdio: ['pipe', 'pipe', 'pipe']
    })
  } catch (e) {
    hooks.onStopped?.()
    return { ok: false, message: e instanceof Error ? e.message : String(e), setup: false }
  }

  /** 声明了收子孙、且这个平台做得了（Windows 上没有 ps / pgrep，只杀本体） */
  const reapOn = hooks.reapDescendants === true && process.platform !== 'win32' && child.pid !== undefined
  const running = (): boolean => child.exitCode === null && child.signalCode === null
  /** `markClosing()` 记下的子孙：告诉对方关会话之前取。对方收到后自己先退了的话，子孙这时已被 1 收养、按 ppid 认不回来，只能靠这份 */
  let marked: number[] | undefined
  /** 记下的那批里此刻还归我们管的（不在 fresh 里的才核：父进程得是本体、1 或记下的那批自己，防 pid 复用） */
  const markedLeft = (fresh: readonly number[]): number[] => {
    const left = (marked ?? []).filter((p) => !fresh.includes(p))
    if (!left.length) return []
    return stillOurs(left, new Set([child.pid!, 1, ...(marked ?? []), ...fresh])) ?? []
  }
  const signalAll = (pids: readonly number[], signal: NodeJS.Signals): void => {
    for (const pid of pids) {
      try {
        process.kill(pid, signal)
      } catch {
        // 已经退出（ESRCH）或不归我们管（EPERM）：不管
      }
    }
  }
  child.once('exit', () => {
    // 关会话时对方自己先退了（我们的 kill 没来得及、或根本不会来 —— 第三方等 session/close 回包时它先退，延后的 kill 就作废了）：
    // 记下的子孙照样收。kill() 已经收过的话 marked 已清空，这里什么都不做
    if (reapOn && marked) {
      const kids = markedLeft([])
      marked = undefined
      signalAll(kids, 'SIGTERM')
    }
    hooks.onStopped?.()
  })
  child.once('error', () => hooks.onStopped?.())
  let buf = ''
  return {
    ok: true,
    proc: {
      completed: new Promise<void>((resolve) => {
        child.once('close', () => resolve())
      }),
      write(line) {
        child.stdin?.write(line)
      },
      onLine(cb) {
        child.stdout?.setEncoding('utf8')
        child.stdout?.on('data', (chunk: string) => {
          buf += chunk
          let i: number
          // 按 \n 切，**最后半行留着** —— JSON-RPC 一行一条，切坏了整条就解析不出来
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).trim()
            buf = buf.slice(i + 1)
            if (line) cb(line)
          }
        })
      },
      onStderr(cb) {
        child.stderr?.setEncoding('utf8')
        // 不解读 stderr —— 那是「判定」，这一层不该猜它是不是致命的
        // （与 `wireProc` 对 stderr 的处理同一条）。只留着给报错时贴尾巴。
        child.stderr?.on('data', (chunk: string) => cb(chunk))
      },
      onExit(cb) {
        child.on('exit', (code, signal) => cb(code, signal))
        // 'error' 是「进程压根没起来」（ENOENT 之类），对上层与退出是同一件事
        child.on('error', () => cb(null, 'error'))
      },
      markClosing() {
        // 只记一次（第一次告诉对方关会话之前那一刻）；本体已经退了就取不到了
        if (!reapOn || marked || !running()) return
        const kids = descendantsOf(child.pid!)
        if (kids === null) console.warn(`[acp] 取不到 pid ${child.pid} 的子孙（ps / pgrep 都失败），关会话前没记下`)
        else marked = kids
      },
      kill(hard) {
        hooks.onStopped?.()
        const signal = hard === true ? 'SIGKILL' : 'SIGTERM'
        // 声明了才收子孙（见 AcpSpawnHooks.reapDescendants）：此刻还取得到的（本体还活着才建树）∪ markClosing 记下的、仍归我们管的。Windows 上只杀本体
        const fresh = reapOn && running() ? descendantsOf(child.pid!) : []
        if (fresh === null) console.warn(`[acp] 取不到 pid ${child.pid} 的子孙（ps / pgrep 都失败），只结束本体与关会话前记下的`)
        const kids = reapOn ? [...(fresh ?? []), ...markedLeft(fresh ?? [])] : []
        marked = undefined
        if (hard === true) child.kill('SIGKILL')
        else child.kill()
        signalAll(kids, signal)
      },
      pid: child.pid
    }
  }
}
