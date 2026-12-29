// 验收 / 试用实例的登记册（2026-11-03）：每个开发期的「被脚本 / agent 驱动的实例」启动时在 ~/.eas-instances/instances/<pid>.json 登记一条，
// 正常退出时注销。回收器（scripts/instances.mjs reap）据此找出「父进程已死 / 到期 / 进程已不在」的残留。
// 只记登记过的：回收器绝不按进程名乱杀，且结束前核对命令行里带登记的 userData（防 pid 被别的进程复用）。
import fs from 'node:fs'
import path from 'node:path'
import { instancesDir } from './instanceGrant.ts'

export interface InstanceEntry {
  pid: number
  ppid: number
  /** verify = 验收（跟随父进程）；trial = 用户授权前台的试用（到期自动关） */
  purpose: 'verify' | 'trial'
  userData: string
  startedAt: number
  expiresAt: number
  appPath: string
}
interface Opts { dir?: string }
const sub = (o: Opts): string => path.join(o.dir ?? instancesDir(), 'instances')

export function registerInstance(e: InstanceEntry, o: Opts = {}): void {
  fs.mkdirSync(sub(o), { recursive: true })
  fs.writeFileSync(path.join(sub(o), `${e.pid}.json`), JSON.stringify(e))
}
export function unregisterInstance(pid: number, o: Opts = {}): void {
  try { fs.rmSync(path.join(sub(o), `${pid}.json`), { force: true }) } catch { /* 没有就算了 */ }
}
export function listInstances(o: Opts = {}): InstanceEntry[] {
  let names: string[] = []
  try { names = fs.readdirSync(sub(o)).filter((n) => /^\d+\.json$/.test(n)) } catch { return [] }
  const out: InstanceEntry[] = []
  for (const n of names) {
    try {
      const e = JSON.parse(fs.readFileSync(path.join(sub(o), n), 'utf8')) as InstanceEntry
      if (typeof e.pid === 'number' && typeof e.expiresAt === 'number' && typeof e.userData === 'string') out.push(e)
    } catch { /* 坏文件跳过 */ }
  }
  return out
}

export interface ReapEnv {
  now: number
  isAlive: (pid: number) => boolean
  /** 进程的完整命令行；取不到给 null */
  commandOf: (pid: number) => string | null
  parentAlive: (pid: number) => boolean
}
export interface ReapAction { pid: number; action: 'forget' | 'terminate'; reason: string; entry: InstanceEntry }

/** 纯规划：每条登记该「只清登记」还是「结束进程」。不动手，由调用方执行。 */
export function planReap(entries: readonly InstanceEntry[], env: ReapEnv): ReapAction[] {
  const out: ReapAction[] = []
  for (const e of entries) {
    if (!env.isAlive(e.pid)) { out.push({ pid: e.pid, action: 'forget', reason: '进程已不在', entry: e }); continue }
    // 身份核对：命令行里必须带登记的 userData，否则 pid 多半被别的进程复用了——只清登记，绝不结束
    const cmd = env.commandOf(e.pid)
    if (!cmd || !cmd.includes(e.userData)) { out.push({ pid: e.pid, action: 'forget', reason: 'pid 已被别的进程复用（命令行对不上）', entry: e }); continue }
    if (e.expiresAt <= env.now) { out.push({ pid: e.pid, action: 'terminate', reason: '到期（最长存活）', entry: e }); continue }
    if (e.purpose === 'verify' && e.ppid > 1 && !env.parentAlive(e.ppid)) out.push({ pid: e.pid, action: 'terminate', reason: '验收实例的父进程已不在', entry: e })
  }
  return out
}
