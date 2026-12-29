// 会话还停在「待登录」时，这家 agent 是不是已经在别处登好了（ACP 通用化 P2c-2 任务 5）：是的话会话顶部横幅的按钮换成「重新连接」。
// 主进程不会因为别处登好就替这个会话重连（它只认自己那次登录），所以要这颗按钮。
//
// 只在「有会话、会话在等登录、而且是新 agent」时才读；一律只读（'peek'），不起它的进程。主进程说这家有动静就再读一次；
// 正在检测 / 登录时读到的是以前的状态，不算。会话又报了一次要登录（`authNeed` 换了对象）从头来过，不留着上一次的「登好了」。
import { useEffect, useState } from 'react'

import type { CliInfo } from '../../../../shared/agentChat.ts'
import type { ChatView } from '../../../../shared/chatReduce.ts'
import { probeAcp, type AcpProbeApi } from './acpAuthProbe.ts'

export interface ReadyElsewhereApi {
  agentChat: AcpProbeApi['agentChat'] & { onAcpAuthChanged: (cb: (p: { cli: string }) => void) => () => void }
}

/** 先读一眼，之后每次推送再读；回退订。晚到的旧回答不算 */
export function watchReadyElsewhere(cliId: string, api: ReadyElsewhereApi, onReady: (ready: boolean) => void): () => void {
  let live = true
  let seq = 0
  const look = async (): Promise<void> => {
    const n = ++seq
    const p = await probeAcp(cliId, 'peek', api).catch(() => null)
    if (live && n === seq) onReady(p?.status?.loggedIn === true && !p.busy)
  }
  const off = api.agentChat.onAcpAuthChanged(({ cli }) => { if (cli === cliId) void look() })
  void look()
  return () => { live = false; off() }
}

export function useReadyElsewhere(cli: CliInfo | null | undefined, waiting: ChatView['authNeed']): boolean {
  const id = waiting && cli?.acp ? cli.id : undefined
  /** 是哪一次「要登录」时登好的：会话又报一次就不算了 */
  const [readyFor, setReadyFor] = useState<ChatView['authNeed']>(undefined)
  useEffect(() => {
    if (!id) return
    return watchReadyElsewhere(id, window.api, (ready) => setReadyFor(ready ? waiting : undefined))
  }, [id, waiting])
  return !!waiting && readyFor === waiting
}
