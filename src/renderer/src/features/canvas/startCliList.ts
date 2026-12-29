// 起始页（空 Frame 与分屏空态，FrameStart.tsx 的 StartOptions）用的 CLI 清单：**整个应用一份**——画布上可能有几十个空 Frame，各拉各的就是几十次 IPC。
//
// 什么时候重取（ACP 通用化 P2c-2 任务 8；原来是拉一次用到关软件，读失败也当「一家都没有」留着，装好 CLI 也不跟着变）：
//   · 读失败不算数：没有现成的就先按「一家都没有」给（界面说暂时无法获取），下一个空 Frame 再问；手里有好的就接着用，不把三颗按钮弄没；
//   · 「配置变了」（CLI_SETUP_CHANGED）：每个 StartOptions 本来就听它（重查登录态），把收到的事件原样交给 `changed`，**同一个事件只重取一次**；
//   · 新 agent 的状态推送（onAcpAuthChanged）：检测发现它没装 / 又装上了也走这条。整个应用订一条，清单里有新 agent 才订，没有了 / 没人看了就退；
//   · 一个起始页都没有的那段时间没人听这些，所以再来的那个先画旧的（不从「正在检查」重来），同时重取一次。
// 重取期间又变了：晚到的旧结果作废。取回来和手里的一样就不通知，几十个空 Frame 不白重画一遍。
//
// 不读 window（api 由调用方交进来），`node --test` 裸跑（startCliList.test.ts；真组件那一段在 frameStart.browser.test.mjs）。
import type { CliInfo } from '../../../../shared/agentChat.ts'
import { noteAcpListed } from '../agentChat/acpAuthProbe.ts'

export interface StartCliApi {
  agentChat: {
    listClis: () => Promise<CliInfo[]>
    onAcpAuthChanged: (cb: (p: { cli: string }) => void) => () => void
  }
}

export interface StartCliList {
  /** 挂着期间一直收最新的清单（手里有就当场给一次）。返回退订 */
  watch(put: (clis: CliInfo[]) => void): () => void
  /** 收到「配置变了」：重取。signal = 那个事件本身，几十个空 Frame 各报一次也只算一次 */
  changed(signal: object): void
}

/** 读不到、手里又没有现成的时给这个：同一个引用，反复失败不反复重画 */
const NOTHING: CliInfo[] = []

export function createStartCliList(api: () => StartCliApi): StartCliList {
  const watchers = new Set<(clis: CliInfo[]) => void>()
  /** 最近一次读到的 */
  let value: CliInfo[] | null = null
  /** value 读到之后一直有人听着变化；false = 下一个挂上来的要重取 */
  let fresh = false
  let busy = false
  /** 第几次读：只认最后一次的结果 */
  let turn = 0
  let seen: object | null = null
  let offPush: (() => void) | null = null

  const tell = (clis: CliInfo[]): void => { for (const put of [...watchers]) put(clis) }

  const listenPush = (): void => {
    if (value?.some((c) => c.acp) && watchers.size) offPush ??= api().agentChat.onAcpAuthChanged(() => { void load() })
    else { offPush?.(); offPush = null }
  }

  const load = async (): Promise<void> => {
    const mine = ++turn
    busy = true
    let got: CliInfo[] | null = null
    try { got = await api().agentChat.listClis() } catch { /* 读不到：下面按失败处理 */ }
    if (mine !== turn) return
    busy = false
    fresh = got !== null
    if (!got) { if (!value) tell(NOTHING); return }
    // 装没装以列表为准：以前检测说的「没装」到这里可能已经过时（acpAuthProbe.ts）
    for (const c of got) if (c.acp) noteAcpListed(c.id, c.available)
    if (value && JSON.stringify(value) === JSON.stringify(got)) return
    value = got
    listenPush()
    tell(got)
  }

  return {
    watch(put) {
      watchers.add(put)
      if (value) put(value)
      if (!fresh && !busy) void load()
      listenPush()
      return () => {
        watchers.delete(put)
        if (watchers.size) return
        // 从这里起没人听变化了：在路上的也作废（它可能是变之前读的）
        turn++
        busy = false
        fresh = false
        listenPush()
      }
    },
    changed(signal) {
      if (signal === seen) return
      seen = signal
      void load()
    }
  }
}

/** 产品里用的那一份 */
export const startCliList = createStartCliList(() => window.api)
