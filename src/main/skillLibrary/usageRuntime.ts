// 用量统计的 electron 一侧：文件 IO（userData/skill-usage.json，临时文件 + rename 原子写）、项目归属、IPC、推送。
// 采集入口 noteSkillUse 由 agentChat/session.ts 的 handleEvent(exec.start) 调；**任何异常都吞掉**（只记日志）——统计绝不能影响会话。
import { app, BrowserWindow } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { guardedHandle } from '../ipcGuard'
import { loadProjects } from '../projects/projects'
import { projectAttribution } from '../runtime/projectAttribution.ts'
import type { SkillWhoData } from '../../shared/skillUsage.ts'
import { skillRootsForUsage } from './index'
import { createSkillUseDedupe, detectSkillUses, type UsageData } from './usage.ts'
import { createUsageStore } from './usageStore.ts'
import { clearWho, getWho, scanWhoNow } from './whoRuntime'

const file = (): string => path.join(app.getPath('userData'), 'skill-usage.json')
let store: ReturnType<typeof createUsageStore> | null = null
const dedupe = createSkillUseDedupe()

function getStore(): ReturnType<typeof createUsageStore> {
  if (store) return store
  store = createUsageStore(
    {
      read: () => { try { return fs.readFileSync(file(), 'utf8') } catch { return null } },
      write: (text) => {
        const tmp = file() + '.tmp'
        fs.mkdirSync(path.dirname(file()), { recursive: true })
        fs.writeFileSync(tmp, text, { mode: 0o600 })
        fs.renameSync(tmp, file())
      }
    },
    {
      now: () => Date.now(),
      schedule: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t) },
      onChange: () => { const d = store!.snapshot(); for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('skillUsage:changed', d) }
    }
  )
  return store
}

export function noteSkillUse(info: { sessionId: string; cli: string; cwd: string; label: string; detail: string; kind?: string }): void {
  try {
    // 便宜的预判：Claude 要是 Skill 工具；其它 CLI 要提到 SKILL.md——不满足就不去读配置算 skill 根
    if (info.cli === 'claude' ? info.label !== 'Skill' : !(info.detail.includes('SKILL.md') || info.label.includes('SKILL.md'))) return
    const uses = detectSkillUses(info, info.cli === 'claude' ? [] : skillRootsForUsage(), os.homedir())
    if (!uses.length) return
    const projectId = projectAttribution(info.cwd, loadProjects())
    const now = Date.now()
    for (const u of uses) {
      if (u.approx && !dedupe.shouldCount(info.sessionId, u.name, now)) continue
      getStore().record({ projectId, name: u.name, approx: u.approx, at: now })
    }
  } catch (e) {
    console.warn('[skillUsage] 采集失败（不影响会话）', e)
  }
}

export function registerSkillUsageHandlers(): void {
  guardedHandle('skillUsage:get', (): UsageData => getStore().snapshot())
  guardedHandle('skillUsage:clear', (): UsageData => { getStore().clear(); clearWho(); return getStore().snapshot() })
  guardedHandle('skillUsage:who', (e): Promise<SkillWhoData> => getWho(e.sender.id))
  guardedHandle('skillUsage:scanWho', (e): Promise<SkillWhoData> => scanWhoNow(e.sender.id))
}

/** 退出前把还没落盘的写下去 */
export function flushSkillUsage(): void {
  try { store?.flush() } catch { /* 退出路径，吞掉 */ }
}
