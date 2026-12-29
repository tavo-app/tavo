// 手机审批（竞品评审 G3，2026-11-02）：记「每段对话此刻在等哪几项审批」。只在内存里，重启就清。
//   · pending：由 approval.request / approval.resolved / turn.done 事件喂，手机据此画审批卡；不碰 hook 与 ACP 两条路本身的等待表。
// 「本对话允许」已于首启 B 期收掉（2026-11-27）：手机只能逐次允许 / 拒绝，不再有任何免询窗口。
// 手机是不可信客户端：判断全在主进程（session.ts 的 approveExternal），这里只管记账与出口整形。
import type { ChatEvent } from '../../shared/agentChat.ts'
import { headCut } from '../../shared/textCut.ts'
import { redactSecrets } from '../assistant/gate.ts'

/** 发给手机的详情上限（字符）。审批详情是命令 / 参数的原文，长的没必要整份交出去；电脑上仍是全文 */
export const DETAIL_MAX = 1200

export interface PhoneApproval {
  approvalId: string
  kind: 'exec' | 'patch' | 'tool'
  title: string
  detail: string
}

/** 回给手机的形状：详情遮过密钥、截过长度；canChat 恒假（保留字段给旧版 iOS：它按 canChat 藏「本对话允许」按钮） */
export interface PhoneApprovalView extends PhoneApproval { canChat: false }

/** redactSecrets 的占位是中文「[已遮]」（给 AI 看的）；手机界面中英都要读，换成语言中立的 [***] */
const neutral = (s: string): string => redactSecrets(s).replaceAll('[已遮]', '[***]') // i18n-allow: 这是在替换 redactSecrets 的中文占位

export function phoneApprovalView(p: PhoneApproval): PhoneApprovalView {
  const raw = neutral(p.detail)
  const detail = raw.length > DETAIL_MAX ? headCut(raw, DETAIL_MAX) + '…' : raw
  return { approvalId: p.approvalId, kind: p.kind, title: neutral(p.title), detail, canChat: false }
}

export interface PhoneApprovals {
  feed(sessionId: string, e: ChatEvent): void
  /** 这段对话此刻在等的审批（先到的在前）；没有就是空数组 */
  pendingOf(sessionId: string): PhoneApproval[]
  /** 对话没了：丢掉它的账 */
  drop(sessionId: string): void
}

export function createPhoneApprovals(): PhoneApprovals {
  const pending = new Map<string, Map<string, PhoneApproval>>()
  return {
    feed(sid, e) {
      if (!sid) return
      if (e.k === 'approval.request') {
        const m = pending.get(sid) ?? new Map<string, PhoneApproval>()
        m.set(e.approvalId, { approvalId: e.approvalId, kind: e.kind, title: e.title, detail: e.detail })
        pending.set(sid, m)
      } else if (e.k === 'approval.resolved') {
        const m = pending.get(sid)
        if (m) { m.delete(e.approvalId); if (!m.size) pending.delete(sid) }
      } else if (e.k === 'turn.done') {
        pending.delete(sid) // 这一轮结束了，没决定的审批都已按拒绝落地
      }
    },
    pendingOf(sid) {
      return [...(pending.get(sid)?.values() ?? [])]
    },
    drop(sid) {
      pending.delete(sid)
    }
  }
}
