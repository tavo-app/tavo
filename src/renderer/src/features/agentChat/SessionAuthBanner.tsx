// 会话**里**的顶部提醒（ACP 通用化 P2c-2 任务 5）：新 agent 的会话停下来等登录 / 等配置时，顶部出一条，和空态那条是同一个 ChatSetupBanner。
// 只提醒、不自己弹面板——会话跑到一半跳出个弹窗，会打断正在看的东西。
//
// 已经在别处（别的对话、它自己的终端）登好了，这个会话还停着：按钮换成「重新连接」，点了只让这个会话重连，不再走一遍登录。
// 主进程只在「会话没了 / 已经不在等登录」时回不行，那两种会话自己会再推状态过来，这里不另报。
//
// 内置三家的会话从不报 `authNeed`，这里什么都不画，会话界面和原来一样。独立成组件：两个 hook 不用挂到 AgentChatView 那个
// 「有会话就提前 return」的前面。
import { useState } from 'react'

import type { CliInfo } from '../../../../shared/agentChat'
import type { ChatView } from '../../../../shared/chatReduce.ts'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { ChatSetupBanner, useHeldSetupBanner } from './ChatSetupBanner'
import { sessionAuthBanner } from './setupEntries.ts'
import { useReadyElsewhere } from './useSessionAuth.ts'

export function SessionAuthBanner({ id, cli, sessionId, authNeed, onSetup }: {
  id: string
  cli: CliInfo | null
  sessionId: string
  authNeed: ChatView['authNeed']
  /** 「登录 / 开始配置」：打开这家的面板 */
  onSetup: (cli: CliInfo) => void
}): JSX.Element | null {
  const readyElsewhere = useReadyElsewhere(cli, authNeed)
  const banner = useHeldSetupBanner(sessionAuthBanner({ cli, authNeed, readyElsewhere }), { detecting: false, selectedId: cli?.id ?? null })
  const [busy, setBusy] = useState(false)
  if (!cli?.acp) return null
  const reconnect = async (): Promise<void> => {
    setBusy(true)
    await window.api.agentChat.acpReconnect(sessionId).catch(() => {})
    setBusy(false)
  }
  return (
    <MotionDisclosure open={banner.open} id={id} className="ac-setup-reveal">
      {banner.entry && <ChatSetupBanner entry={banner.entry} busy={busy} onAction={(e) => { if (e.action === 'reconnect') void reconnect(); else if (e.cli) onSetup(e.cli) }} />}
    </MotionDisclosure>
  )
}
