// 手机上看「以前聊过的」：把电脑上落盘的对话记录（agentHistory，按画布节点存）和这次运行在内存里记的
// （agentChat/transcript.ts）拼成一份给手机。
//
// 为什么要有这一层（2026-10-02 真机回归，用户：「打开之后我看不到任何信息」）：
// 手机原来只读 transcript —— 那是**本次启动之后**主进程在事件流上记的。重启一次 Eas-Term，
// 画布上所有对话都是「没启动」，电脑上点开有完整历史，手机上一律空白。
//
// 拼法：落盘记录在前；内存里比落盘时刻（savedAt）**更晚**的接在后面。
// 渲染层每轮结束会把整段写盘，所以 savedAt 之前的内存条目已经在盘上了 —— 按时刻切，不按文字去重
//（一轮回复在内存里可能是好几段 text.done，盘上是拼好的一整段，文字对不上）。
// 渲染层还没写盘（这一轮没说完、写盘失败）时 savedAt 停在旧时刻，内存条目全部接上，也对。
// （面板一直挂着——视口外 / 后台空间只 hidden 不卸载——所以不再有「组件被裁掉、不写盘」那一种。）
//
// 这里只服务 `transcript` 动作（终端、旧 App、老电脑退回时）。2026-10-22 起手机读 AI 对话走 `chat`：
// 磁盘存档前缀 + 主进程归约器那份按轮次拼（phone/chatView.ts 的 mergeTurns，按 seq 对齐，不按时刻切），不走这里。
//
// 征询卡（2026-10-21）：落盘的轮次里带着 cards（卡片置底，在这轮文字后面），内存里的卡是单独的记录（transcript.ts pushCard）。
// 两边都按卡片 id 去重；卡摆出之后的状态变化（已回应 / 过期）以内存里那笔为准（cardStates）——落盘那份可能还停在「待回应」。
// 用户消息里的机读标记（【卡片回应 …】、协作标记）剥掉再给手机，同电脑上的气泡（MessageList）。
import { MAX_TEXT, type CardState, type TranscriptEntry } from '../agentChat/transcript.ts'
import { HOST_CARD_KINDS, type ChatCard } from '../../shared/chatCard.ts'
import { stripHostMarkers } from '../../shared/assistantMention.ts'
import { tm } from '../../shared/i18n/current.ts'
import { headCut } from '../../shared/textCut.ts'

export interface DiskHistory {
  turns: readonly unknown[]
  savedAt: number
}

/** 单条封顶，跟 transcript.ts 同一个上限、同一句截断说明；不从一对代理项中间切开（终审 F4） */
export function clipForPhone(text: string, max = MAX_TEXT): string {
  return text.length > max ? headCut(text, max) + '\n' + tm('errCore.phone.truncatedMore', { n: text.length - max }) : text
}

/** 落盘的卡片只认形状对的（自己写的文件也可能被旧版本 / 手改弄坏） */
function diskCard(x: unknown): ChatCard | null {
  if (!x || typeof x !== 'object') return null
  const c = x as Partial<ChatCard>
  return typeof c.id === 'string' && typeof c.title === 'string' && typeof c.kind === 'string' && HOST_CARD_KINDS.includes(c.kind) &&
    !!c.body && typeof c.body === 'object' && typeof c.status === 'string' ? (c as ChatCard) : null
}

/** 用户消息去掉机读标记（卡片回应、协作）；剥完是空的就不显示 */
const userText = (s: string): string => stripHostMarkers(s).trim()

export function mergeForPhone(disk: DiskHistory | null, live: readonly TranscriptEntry[], n = 40, cardStates?: ReadonlyMap<string, CardState>): TranscriptEntry[] {
  const old: TranscriptEntry[] = []
  const seen = new Set<string>()
  for (const x of disk?.turns ?? []) {
    if (!x || typeof x !== 'object') continue
    const t = x as { role?: unknown; text?: unknown; seq?: unknown; cards?: unknown }
    if (t.role !== 'user' && t.role !== 'assistant') continue
    const at = typeof t.seq === 'number' ? t.seq : 0
    const raw = typeof t.text === 'string' ? t.text.trim() : ''
    const text = t.role === 'user' ? userText(raw) : raw
    // 只有工具调用、没说话的那轮：手机上不给空气泡（带卡的照样给卡）
    if (text) old.push({ role: t.role, text: clipForPhone(text), at })
    if (t.role === 'assistant' && Array.isArray(t.cards)) {
      for (const c of t.cards) {
        const card = diskCard(c)
        if (!card || seen.has(card.id)) continue
        seen.add(card.id)
        old.push({ role: 'assistant', text: '', at, card })
      }
    }
  }
  const cut = disk?.savedAt ?? 0
  const fresh: TranscriptEntry[] = []
  for (const e of live) {
    if (e.at <= cut) continue
    if (e.card) {
      if (seen.has(e.card.id)) continue
      seen.add(e.card.id)
      fresh.push(e)
    } else if (e.role === 'user') {
      const text = userText(e.text)
      if (text) fresh.push({ ...e, text })
    } else fresh.push(e)
  }
  const all = [...old, ...fresh].slice(-n)
  if (!cardStates?.size) return all
  return all.map((e) => {
    const s = e.card && cardStates.get(e.card.id)
    return s && e.card ? { ...e, card: { ...e.card, status: s.status, ...(s.answer ? { answer: s.answer } : {}) } } : e
  })
}
