// 状态面板对话行的头像与模型字（ACP 通用化 P2c-1 任务 9）。行怎么拼在 StatusCapsule 的 StatusPanel；这里只放纯函数与两个小件，statusRowMeta.test.mjs 渲染真组件钉住。
//
// · rowAgentOf：行 → { cli, model, card }。**只经 chatRowMetaOf 合**（不许自己拼 pane.cli ?? pane.resumeCli，下拉换过 pane.cli 不变）；
//   没有 leafId 的行（真终端 / 项目 Bot / 团队两种合成行）返回 null——它们不画头像也不画模型。sessionId 取行的 ptyId（agent 叶子的 ptyId 就是 sessionId）。
//   chatLive 表、会话快照、角色卡都由列表层（StatusPanel）订阅一次传进来，这里不订阅。
// · StatusRowFace：标题前的 16 头像（套了角色 = 角色头像叠 agent 角标）。悬停写全「角色 · agent · 模型」走 data-tip（AgentAvatar 不出原生 title），读屏念「角色 · agent」。
//   still：低性能档 / 面板离屏时用静止帧。
// · StatusRowModel：标题后的模型字，SmoothWidth 截断档 + SwapText；宽度上限在 statusRowMeta.css（18 个等宽字），外层 data-tip 给全名。
//   不知道模型也常驻、挂空串（2026-12-09，P2c-1 终审 A-I1：从无到有 / 从有到无都有宽度过渡，不再一帧冒出、标题不跳），带 data-empty、不带提示，
//   CSS 用它把前面那道行内间距抵掉（和原来不画一样），模型来了间距跟着滑出来。
import type { JSX, ReactNode } from 'react'
import type { AgentRole } from '../../../../shared/types'
import type { SessionBrief } from '../../../../shared/agentChat.ts'
import { chatRowMetaOf } from '../agentChat/chatRowMeta.ts'
import { AgentAvatar, agentFaceText } from '../../ui/AgentAvatar'
import { SmoothWidth } from '../../ui/motion/SmoothWidth'
import { SwapText } from '../../ui/motion/SwapText.tsx'
import type { StatusRow } from './spaceTally.ts'
import './statusRowMeta.css'

export interface RowAgent {
  cli?: string
  model?: string
  card?: AgentRole
}

export function rowAgentOf(
  r: StatusRow,
  live: ReadonlyMap<string, { cli?: string; model?: string }>,
  briefs: readonly SessionBrief[] | null,
  cardOf: (roleId: string | undefined | null) => AgentRole | undefined
): RowAgent | null {
  if (!r.leafId || r.bot || r.kind === 'team-task' || r.kind === 'team-approval') return null
  const m = chatRowMetaOf({ leafId: r.leafId, sessionId: r.ptyId, paneCli: r.paneCli, resumeCli: r.resumeCli, live, briefs })
  const card = cardOf(r.roleId)
  return { ...(m.cli ? { cli: m.cli } : {}), ...(m.model ? { model: m.model } : {}), ...(card ? { card } : {}) }
}

export function StatusRowFace({ cli, card, model, still }: { cli?: string; card?: AgentRole; model?: string; still: boolean }): JSX.Element {
  const face = agentFaceText(card, cli, model)
  return (
    <span className="sp-row-face" {...(face.tip ? { 'data-tip': face.tip } : {})} {...(face.label ? { role: 'img', 'aria-label': face.label } : {})}>
      <AgentAvatar cliId={cli} card={card} still={still} size={16} title="" />
    </span>
  )
}

export function StatusRowModel({ leafId, model }: { leafId: string; model: string | undefined }): ReactNode {
  return (
    <span key={leafId} className="sp-row-model" {...(model ? { 'data-tip': model } : { 'data-empty': '' })}>
      <SmoothWidth truncate><SwapText text={model ?? ''} /></SmoothWidth>
    </span>
  )
}
