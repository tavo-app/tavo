// 规范文件同级互通的真依赖（设置开关、固定位置、写边界）与 IPC。逻辑在 engine / turnRules / entries。
//
// 写边界：项目那份走 fsGuard 的 `guardPath`（只在登记过的项目里）；总纲领只有两个固定位置（Claude 配置目录的 CLAUDE.md、
// Codex 配置目录的 AGENTS.md），路径由主进程算，界面只回 note 的 id 与动作，递不进任何路径。
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'

import type { ChatEvent } from '../../shared/agentChat.ts'
import { isRulesAction, type RulesActResult } from '../../shared/rulesSync.ts'
import { defaultConfigDir } from '../accounts/service.ts'
import { findGitRoot } from '../agentChat/acp/projectRules.ts'
import { applicationHome } from '../appHome.ts'
import { guardPath } from '../fileAccess/fsGuard'
import { guardedHandle } from '../ipcGuard'
import { getPrefs } from '../prefs.ts'
import { setGlobalRulesSource } from './globalRules.ts'
import { createRulesEngine, type RulesEngine, type RulesPair } from './engine.ts'
import { createTurnRules, type SessionRules } from './turnRules.ts'

const globalPair = (): RulesPair => ({ level: 'global', claude: path.join(defaultConfigDir('claude'), 'CLAUDE.md'), agents: path.join(defaultConfigDir('codex'), 'AGENTS.md') })

let engine: RulesEngine | null = null
function rulesEngine(): RulesEngine {
  engine ??= createRulesEngine({
    dir: path.join(app.getPath('userData'), 'rules-sync'),
    canWrite(pair, file) {
      if (pair.level === 'project') return guardPath(file).ok
      const now = globalPair()
      return file === now.claude || file === now.agents
    },
    usesCli: (side) => fs.existsSync(defaultConfigDir(side === 'claude' ? 'claude' : 'codex'))
  })
  return engine
}

/** 一段对话一只（session.ts 的 trackShellDiff 里建，会话换目录就换一只） */
export function sessionTurnRules(cwd: string): SessionRules {
  return createTurnRules(cwd, {
    engine: { settle: (...a) => rulesEngine().settle(...a) },
    enabled: (level) => (level === 'project' ? getPrefs().rulesSyncProject : getPrefs().rulesSyncGlobal),
    globalPair,
    gitRoot: findGitRoot,
    notProject(dir) {
      const home = applicationHome()
      return [home, defaultConfigDir('claude'), defaultConfigDir('codex')].some((d) => path.resolve(d) === path.resolve(dir))
    }
  })
}

/** 每条提示是哪段对话发的：在行上撤销 / 选择后，更新沿同一条路发回去，手机与主进程那份对话记录才跟着变（重启后没有，界面自己那份仍会更新） */
const senders = new Map<string, (e: ChatEvent) => void>()
const MAX_SENDERS = 200

/** 把会话事件喂给跟踪器（`emit` = null：团队空间的私密任务，不结算、不写文件）；一轮结束时有话要说就补发一条。出任何错都只是少一行提示，不影响会话 */
export function feedRules(rules: SessionRules, e: ChatEvent, emit: ((e: ChatEvent) => void) | null): void {
  try {
    if (e.k === 'turn.start') rules.turnStart()
    else if (e.k === 'exec.start') rules.tool(e.kind, e.detail, e.execId)
    else if (e.k === 'turn.done' && emit) {
      // 等这一轮的 turn.done 先发出去，再补这条
      const r = rules.turnEnd()
      if (!r) return
      for (const n of r.notes) senders.set(n.id, emit)
      while (senders.size > MAX_SENDERS) senders.delete(senders.keys().next().value!)
      queueMicrotask(() => emit({ k: 'rules.sync', execId: r.anchor, notes: r.notes }))
    }
  } catch (err) { console.error('[rulesSync]', (err as Error).message) }
}

export function registerRulesSyncHandlers(): void {
  setGlobalRulesSource(() => { const { claude, agents } = globalPair(); return { enabled: getPrefs().rulesSyncGlobal, claude, agents } })
  guardedHandle('rulesSync:act', (_e, id: unknown, action: unknown): RulesActResult => {
    if (typeof id !== 'string' || !isRulesAction(action)) return { ok: false, reason: 'failed' }
    try {
      const r = rulesEngine().act(id, action)
      if (r.ok) senders.get(id)?.({ k: 'rules.sync', execId: '', notes: [r.note] })
      return r
    } catch (e) { console.error('[rulesSync]', (e as Error).message); return { ok: false, reason: 'failed' } }
  })
}
