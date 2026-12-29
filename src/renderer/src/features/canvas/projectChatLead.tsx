// 双击项目菜单对话子菜单里一行左边那块与右边的模型字（ACP 通用化 P2c-1 任务 8，样子照 demo 第 2 屏）。
// 行怎么拼（经 chatRowMetaOf 取 agent 与模型、Bot 对话分走）在 CanvasStage 的 chatRow / botRow；这里只画，canvasMenuMeta.test.mjs 渲染真组件钉住。
//
// · chatLead：状态格（StatusIcon 14，换状态经 SwapIcon 有图标级过渡；没状态空着照样占 14）· 头像格（AgentAvatar 16，套了角色 = 角色头像叠 agent 角标）。
//   头像格悬停写全「角色 · agent · 模型」（data-tip，AgentAvatar 不出原生 title），读屏念「角色 · agent」；菜单一闪而过，头像用静止帧。
// · botLead：项目 Bot 对话行左边同宽的空占位（aria-hidden、不画东西）。Bot 行自己的样子（右侧状态图标）不变，
//   只为混排时标题左沿与 agent 行对齐——改版前所有行都从行的 padding 起，是齐的（复核第 1 轮 I1）。
// · chatMeta：模型字，SmoothWidth 截断档 + SwapText（换字有过渡、宽度滑过去），同侧栏会话行与画布节点头的模型字：
//   截断档里 SwapText 出纯行内文字、整串淡入淡出，不像默认档那样把「5.5」里的数字一位位滚（模型名不是计数）；也因此省略号不会被滚动数字的
//   ::before 压住（高亮行上照样完整）。宽度上限在 cctxMeta.css 的 .cctx-meta（18 个等宽字），超长 id 出省略号，外面那层 span 的 data-tip 给全名。
//   不知道模型也常驻、挂空串（2026-12-09，P2c-1 终审 A-I1：模型从无到有 / 从有到无也有宽度过渡），外层带 data-empty、不带提示；
//   cctxMeta.css 据此把 .cctx-meta 前面那道菜单项间距抵掉（和原来不画一样），模型来了间距一起滑出来。
// · 组合件与模型字都按 leafId 做 key。CanvasContextMenu 的行按下标做 key，而且**不能改**：整行换成稳定 key 时，
//   slideHighlight 的高亮块会跟着被挪走的那一行跑、离开静止的鼠标。按下标的行里，同一个下标上换成了别的对话时，
//   这里的 key 变了 → 整块重挂、不播过渡（不把别人的图标 / 字「换」成这条的）；同一条对话留在原位才播（复核第 1 轮 I2）。
//   已知局限：状态切到「已完成」一定换组，行挪到上面的「已完成」组，单行过渡帮不上，要靠行级位移动画——2026-11-23 起就这样，没做。
import type { JSX, ReactNode } from 'react'
import type { AgentRole } from '../../../../shared/types'
import type { TermState } from '../status/machine.ts'
import { StatusIcon } from '../status/StatusIcon'
import { AgentAvatar, agentFaceText } from '../../ui/AgentAvatar'
import { SwapIcon } from '../../ui/motion/SwapIcon.tsx'
import { SmoothWidth } from '../../ui/motion/SmoothWidth'
import { SwapText } from '../../ui/motion/SwapText.tsx'

/** 状态格与头像格的边长（Bot 行的占位用同一组数，两种行的标题起点才一致） */
export const LEAD_ST = 14
export const LEAD_FACE = 16

export function chatLead({ leafId, state, cliId, card, model }: {
  leafId: string
  state: TermState | null
  cliId?: string
  card?: AgentRole
  model?: string
}): JSX.Element {
  const face = agentFaceText(card, cliId, model)
  return (
    <span className="cctx-lead" key={leafId}>
      <span className="cctx-lead-st" style={{ width: LEAD_ST, height: LEAD_ST }}>
        <SwapIcon id={state ?? ''}>{state ? <StatusIcon state={state} size={LEAD_ST} /> : null}</SwapIcon>
      </span>
      <span className="cctx-lead-face" style={{ width: LEAD_FACE, height: LEAD_FACE }}
        {...(face.tip ? { 'data-tip': face.tip } : {})} {...(face.label ? { role: 'img', 'aria-label': face.label } : {})}>
        <AgentAvatar cliId={cliId} card={card} still size={LEAD_FACE} title="" />
      </span>
    </span>
  )
}

export function botLead(): JSX.Element {
  return (
    <span className="cctx-lead" aria-hidden="true">
      <span className="cctx-lead-st" style={{ width: LEAD_ST, height: LEAD_ST }} />
      <span className="cctx-lead-face" style={{ width: LEAD_FACE, height: LEAD_FACE }} />
    </span>
  )
}

export function chatMeta(leafId: string, model: string | undefined): ReactNode {
  return <span key={leafId} {...(model ? { 'data-tip': model } : { 'data-empty': '' })}><SmoothWidth truncate><SwapText text={model ?? ''} /></SmoothWidth></span>
}
