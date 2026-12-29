// 助理对话「是哪一段」（v2，2026-10-22）：每段对话一个自己的存档名（asst-…），正在聊的那段正常对话记成「当前」（本机 localStorage）。
// 原来正常 / 无痕各用一个固定存档名：点「新对话」或重启后，新开的对话框把上一段原样读回来，还挂着「接不回上下文」——
// 「新对话」等于没新，「历史对话」也分不出段。现在：
//   · 新对话 = 新存档名，旧的那段留在历史里（历史面板按助理目录列出）；
//   · 重启后接着「当前」那段，带上它的 resumeId（模型接得回上下文，不再是只看得见、接不上）；
//   · 无痕每次都是新的一段，不碰「当前」。
// 纯逻辑，不引 store / React，单测直接跑；读写 localStorage 的两行在 assistantChat.ts。

export interface AssistantConvPointer { key: string; resumeId?: string; resumeCli?: string }

/** localStorage 里记「当前那段正常对话」的格子；与「助理下一段用哪个 AI」那格分开 */
export const ASSISTANT_POINTER_KEY = 'eas.assistant.current'
export const ASSISTANT_CLI_KEY = 'eas.assistant.cli'

/** 与主进程 safeHistoryKey 同一个白名单（main/chatHistory/agentHistoryKey.ts）：不在里面的存档名读写都会被拒 */
const SAFE_KEY = /^[A-Za-z0-9_-]{1,120}$/

/** 这段助理对话的存档名。pane 上没带（旧数据）退回原来的固定名 */
export function assistantHistKey(pane: { assistantChatKey?: string; assistantIncognito?: boolean }): string {
  return pane.assistantChatKey ?? (pane.assistantIncognito ? 'assistant-incognito' : 'assistant-main')
}

export function newAssistantChatKey(now: number, rand: () => number): string {
  return 'asst-' + now.toString(36) + Math.floor(rand() * 36 ** 6).toString(36).padStart(6, '0')
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

function pointer(key: string, resumeId?: string, resumeCli?: string): AssistantConvPointer {
  return { key, ...(resumeId ? { resumeId } : {}), ...(resumeCli ? { resumeCli } : {}) }
}

/** 读指针：坏数据一律当没有（不能因为一格本地数据坏了就打不开助理） */
export function parsePointer(raw: string | null): AssistantConvPointer | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Record<string, unknown> | null
    const key = str(v?.key)
    return key && SAFE_KEY.test(key) ? pointer(key, str(v?.resumeId), str(v?.resumeCli)) : null
  } catch {
    return null
  }
}

export type AssistantOpenPlan =
  | { keep: true }
  /** pointer：undefined = 不动；有值 = 写成新的「当前」 */
  | { keep: false; incognito: boolean; conv: AssistantConvPointer; pointer: AssistantConvPointer | undefined }

/** 打开助理对话时该开哪一段。cur = 现在开着的那段（没有为 null） */
export function planAssistantOpen(input: {
  cur: { incognito: boolean; key?: string } | null
  want: { incognito?: boolean; fresh?: boolean; open?: AssistantConvPointer }
  pointer: AssistantConvPointer | null
  newKey: () => string
}): AssistantOpenPlan {
  const { cur, want, pointer: cur0 } = input
  const incognito = want.incognito ?? cur?.incognito ?? false
  if (want.open) {
    if (cur && cur.incognito === incognito && cur.key === want.open.key) return { keep: true }
    return { keep: false, incognito, conv: want.open, pointer: incognito ? undefined : want.open }
  }
  if (cur && cur.incognito === incognito && !want.fresh) return { keep: true }
  if (want.fresh || incognito) {
    const conv = { key: input.newKey() }
    return { keep: false, incognito, conv, pointer: incognito ? undefined : conv }
  }
  if (cur0) return { keep: false, incognito, conv: cur0, pointer: undefined }
  const conv = { key: input.newKey() }
  return { keep: false, incognito, conv, pointer: conv }
}

/** 正在聊的正常对话报回 / 清掉 resumeId 后，「当前」指针该变成什么。null = 不用写 */
export function nextPointerFor(
  cur: AssistantConvPointer | null,
  leaf: { incognito: boolean; key?: string; resumeId?: string; resumeCli?: string }
): AssistantConvPointer | null {
  if (leaf.incognito || !leaf.key) return null
  const next = pointer(leaf.key, leaf.resumeId, leaf.resumeCli)
  if (cur && cur.key === next.key && cur.resumeId === next.resumeId && cur.resumeCli === next.resumeCli) return null
  return next
}
