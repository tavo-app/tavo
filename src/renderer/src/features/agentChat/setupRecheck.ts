// 顶部横幅所在的空对话什么时候重查登录 / 配置状态（P2c-1 真机矩阵修正，2026-12-09）。
//
// 只由 AgentChatView 那个 effect 挂：横幅出着（showSetupEntries）或拿到「还没查」（auth.unchecked）时才挂；重查 = 这个对话自己的
// authRevision 加一，别的对话不重渲染。两路信号：
//   · 「配置变了」（CLI_SETUP_CHANGED：任何一处配置完成 / 关掉授权面板 / 首启确认）——哪家都听，同以前；
//   · 主进程的 omp:statusChanged——只有 provider-key（今天是 ET-harness）听。omp:status 不等探测（2026-11-14），拿缓存立刻回答，
//     背景探测落地、清单和上次推过的不一样时主进程推这一下（冷启动第一次探完、新登了一家）。不听的话横幅停在缓存还空时那个答案上。
//     Claude / Codex 不挂（它们的状态不走这条通道）。
// 「刚存完服务商、清单没变」那一下主进程不推（签名一样），靠的是重查本身读到新值：见 ompAuthProbe.ts 的 defaultProviderConfirmed。
//   · 主进程的 agentChat:acpAuthChanged（P2c-2 任务 4）——只有选中新 agent（`cli.acp`）的空对话听，而且只听自己那家。横幅没出也挂着：
//     检测是别的对话、登录面板、会话发起的时，这个对话也要跟着变。重查读的是 'peek'，不会再起那家的进程；加的是 acpRevision 不是 authRevision
//     （后者是角色区、模型区的 key，推送一来就重建会丢没保存的角色草稿）。列表没变、检测却说没装时，peek 给的就是那句「没装」（acpAuthProbe.ts 记着）。
import type { CliInfo } from '../../../../shared/agentChat.ts'
import { CLI_SETUP_CHANGED } from './cliSetupSignal.ts'

export interface SetupRecheckOptions {
  /** 选中的这家走 provider-key 那条状态通道（`authProbeFor(cli) === 'provider-key'`）：多听 omp:statusChanged */
  providerKey: boolean
  /** 选中的是新 agent 时给它的 id：只听 acpAuthChanged 里它那家。不给 / false = 不听 */
  acp?: string | false
  /** 这个对话此刻知道的「它装着没有」（`cli.available`）；已经换了别家 / 卸载了回 undefined，晚到的推送就什么都不做 */
  acpInstalled?: () => boolean | undefined
  /** 列表里「装没装」变了：重读列表（不是重查登录态） */
  relist?: () => void
  /** 测试注入；缺省 window */
  target?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>
  /** 测试注入；缺省 window.api.omp。老 preload 没有 onStatusChanged 时只听「配置变了」 */
  omp?: { onStatusChanged?: (cb: () => void) => (() => void) | void }
  /** 测试注入；缺省 window.api.agentChat */
  agentChat?: { onAcpAuthChanged: (cb: (p: { cli: string }) => void) => () => void; listClis: () => Promise<Pick<CliInfo, 'id' | 'available'>[]> }
}

/** 挂上重查的监听，返回退订（effect 的清理直接用它）。
 *  新 agent 那一路推来时先对一眼列表：检测发现它没装时，主进程先作废列表缓存再推，所以这里读到的是新的；
 *  **列表变了以列表为准**——卸载之后主进程的 acpPeek 可能退回以前记下的「就绪」。没变就照常重查。
 *  读列表途中 effect 重挂（登录预检把 auth 清空就会）不算作废：丢了这一下，这个对话会一直停在「检测中」；该不该做由 `acpInstalled` 说 */
export function listenSetupRecheck(recheck: () => void, o: SetupRecheckOptions): () => void {
  const target = o.target ?? window
  target.addEventListener(CLI_SETUP_CHANGED, recheck)
  const offOmp = o.providerKey ? (o.omp ?? window.api.omp).onStatusChanged?.(recheck) : undefined
  const { acp } = o
  const offAcp = acp ? listenAcp(acp, recheck, o, o.agentChat ?? window.api.agentChat) : undefined
  return () => {
    target.removeEventListener(CLI_SETUP_CHANGED, recheck)
    if (typeof offOmp === 'function') offOmp()
    offAcp?.()
  }
}

function listenAcp(id: string, recheck: () => void, o: SetupRecheckOptions, chat: NonNullable<SetupRecheckOptions['agentChat']>): () => void {
  const onPush = async (): Promise<void> => {
    const list = await chat.listClis().catch(() => null)
    const known = o.acpInstalled?.()
    if (known === undefined) return
    // 读到了、里面却没有它 = 试验开关关了：也重读列表，由那边标成没打开（P2d 任务 4）。列表没读成的照常重查
    if (list && list.find((c) => c.id === id)?.available !== known) o.relist?.()
    else recheck()
  }
  return chat.onAcpAuthChanged(({ cli }) => { if (cli === id) void onPush() })
}
