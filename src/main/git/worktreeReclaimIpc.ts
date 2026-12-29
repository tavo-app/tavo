// 工作副本自动回收的 electron 接线（2026-12-28）：什么时候跑、谁在用、记录存哪、设置页的几条 IPC。
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { guardedHandle } from '../ipcGuard'
import { alog } from '../cliAuth/log.ts'
import { tm } from '../../shared/i18n/current.ts'
import type { TreeInfo } from '../../shared/worktreeReclaim.ts'
import { loadProjects } from '../projects/projects'
import { onConfirmedQuit } from '../runtime/quitBoundary.ts'
import { memoryCritical } from '../runtime/perfTierService.ts'
import { boardSessionCwds } from './collabBoard.ts'
import { setWorkingCopyHost } from './workingCopyGate.ts'
import { createReclaimer, parseLsofCwds } from './worktreeReclaimer.ts'

const FIRST_RUN_MS = 10 * 60_000
const EVERY_MS = 6 * 3600_000

/** 系统里所有进程的当前目录。Windows 没有便宜可靠的办法 → null → 不自动删 */
function processCwds(): Promise<string[] | null> {
  if (process.platform === 'linux') {
    try {
      return Promise.resolve(fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n)).flatMap((n) => { try { return [fs.readlinkSync(`/proc/${n}/cwd`)] } catch { return [] } }))
    } catch { return Promise.resolve(null) }
  }
  if (process.platform !== 'darwin') return Promise.resolve(null)
  // 退出码不看：别的用户的进程读不到时 lsof 也回 1；有没有查成，看它列没列出我们自己
  return new Promise((resolve) => execFile('/usr/sbin/lsof', ['-w', '-d', 'cwd', '-Fpn'], { timeout: 20_000, maxBuffer: 16 * 1024 * 1024 }, (_e, out) => resolve(parseLsofCwds(String(out), process.pid))))
}

const canvasFile = (): string => path.join(app.getPath('userData'), 'canvas.json')
function canvasText(): string | null {
  try { return fs.readFileSync(canvasFile(), 'utf8') } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? '' : null }
}
/** 画布上哪段对话在用这份副本，它的存档最后写于什么时候 */
function chatAt(info: TreeInfo): number {
  let at = 0
  try {
    const canvas = JSON.parse(canvasText() || '{}') as { frames?: { nodes?: { id?: string; chatId?: string; pane?: { worktree?: { relPath?: string; branch?: string } } }[] }[] }
    for (const n of (canvas.frames ?? []).flatMap((f) => f.nodes ?? [])) {
      const w = n.pane?.worktree, key = n.chatId ?? n.id
      if (w?.relPath !== info.rel || w.branch !== info.branch || !key || !/^[\w-]+$/.test(key)) continue
      try { at = Math.max(at, fs.statSync(path.join(app.getPath('userData'), 'agent-history', `${key}.json`)).mtimeMs) } catch { /* 没说过话 */ }
    }
  } catch { /* 画布读不懂：canvasText 那一条已经会挡住 */ }
  return at
}

export function registerWorktreeReclaim(): void {
  const ms = (v: string | undefined): number | undefined => (v === undefined ? undefined : Number(v))
  const idleMs = process.env.EAS_VERIFY === '1' && !app.isPackaged ? ms(process.env.EAS_RECLAIM_IDLE_MS) : undefined
  const delayMs = process.env.EAS_VERIFY === '1' && !app.isPackaged ? ms(process.env.EAS_RECLAIM_DELAY_MS) : undefined
  // 开发 / 验收实例常带着真实的项目清单，却不知道正式版里谁在用哪棵树：没明说就绝不自己动手
  const auto = app.isPackaged || (process.env.EAS_VERIFY === '1' && !app.isPackaged && process.env.EAS_RECLAIM === '1')
  const r = createReclaimer({
    file: path.join(app.getPath('userData'), 'worktree-reclaim.json'),
    projects: loadProjects, now: () => Date.now(), idleMs,
    sessionCwds: boardSessionCwds, processCwds, canvasText, chatAt, busy: memoryCritical,
    log: (line) => alog(`[reclaim] ${line}`),
    failText: (error) => tm('errCore.chat.workingCopyGone', { error })
  })
  setWorkingCopyHost(r)
  let timer: NodeJS.Timeout | undefined
  const next = (after: number): void => { timer = setTimeout(() => { void r.run().finally(() => next(EVERY_MS)) }, after); timer.unref() }
  if (auto) next(delayMs ?? FIRST_RUN_MS)
  onConfirmedQuit(() => { clearTimeout(timer); r.stop() })

  guardedHandle('reclaim:state', () => r.state())
  guardedHandle('reclaim:setEnabled', (_e, on: unknown) => { if (typeof on === 'boolean') r.setEnabled(on); return r.state() })
  guardedHandle('reclaim:approve', async (_e, projectId: unknown) => { if (auto && typeof projectId === 'string') await r.approve(projectId); return r.state() })
  guardedHandle('reclaim:loss', (_e, dir: unknown) => (typeof dir === 'string' && path.isAbsolute(dir) ? r.loss(path.normalize(dir)) : null))
  guardedHandle('reclaim:discard', (_e, dir: unknown, token: unknown) =>
    typeof dir === 'string' && path.isAbsolute(dir) && typeof token === 'string' ? r.discard(path.normalize(dir), token) : 'failed')
}
