// 对话摘要「提炼」的主进程接线：把 summaryDistill（零 electron）接到真实的一次性 AI 调用、账号环境与 IPC。
//
// 这里**没有任何往会话里投递的动作**——提炼是旁路调用，和当前对话的进程、上下文、队列都无关（所以不放进 session.ts）。
// 每个窗口同一时间只跑一个：按钮连点不该变成连着花几次额度（界面那头按钮会转圈禁用，这里是第二道）。
import { app } from 'electron'
import { guardedHandle } from '../ipcGuard'
import { oneShotRunner } from '../assistant/briefService.ts'
import { accountEnvFor } from '../accounts/service.ts'
import { ACCOUNT_ID_RE } from '../../shared/accounts.ts'
import { DISTILL_SYSTEM_PROMPT } from '../../shared/summaryNodes.ts'
import { t } from '../i18n.ts'
import { distillWith, pickDistillCli, type DistillResult } from './summaryDistill.ts'

const abort = new AbortController()
app.on('will-quit', () => abort.abort())

/** 正在提炼的窗口（webContents id） */
const inFlight = new Set<number>()

export function registerSummaryDistill(): void {
  guardedHandle('agentChat:distillSummary', async (e, args: unknown): Promise<DistillResult> => {
    const a = (args ?? {}) as { cli?: unknown; accountId?: unknown; text?: unknown }
    const cli = pickDistillCli(a.cli)
    if (!cli) return { ok: false, code: 'unsupported' }
    if (typeof a.text !== 'string') return { ok: false, code: 'empty' }
    if (inFlight.has(e.sender.id)) return { ok: false, code: 'busy' }
    // 这段对话绑的账号（默认账号不带）：用它的登录去提炼，不然会出现「这个号聊得好好的，提炼却说没登录」
    const acct = accountEnvFor(cli, typeof a.accountId === 'string' && ACCOUNT_ID_RE.test(a.accountId) ? a.accountId : undefined)
    if (!acct.ok) return { ok: false, code: 'notLoggedIn' }
    inFlight.add(e.sender.id)
    try {
      const run = oneShotRunner(cli, {
        system: DISTILL_SYSTEM_PROMPT,
        taskName: () => t('errCore.chat.distillTask'),
        idPrefix: 'chat-distill',
        accountEnv: acct.env,
        timeoutMs: 60_000,
        // 用户点了按钮在等结果（不是知识库补全 / 定时简报那种背景任务）：和起终端 / 起 TAVO harness 会话同一个
        // interactive 口径——只在机器真的「严重资源紧急」时才等，不吃常规 50%/80% 软阈值那条队（2026-11-24）
        interactive: true
      })
      return await distillWith(run, a.text, abort.signal)
    } finally {
      inFlight.delete(e.sender.id)
    }
  })
}
