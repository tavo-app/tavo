// 助理对话的「手」：保证渲染层有且只有一个助理对话节点，并在「无痕切换 / 新对话 / 从历史里点开一段」时换一个。
//
// 对话本身是一个普通的 AI 对话窗格（owner:'assistant'，没有画布节点，起在后台标签页里，同团队成员浮窗那条路）：
// 它由全局窗格层 PaneLayer 渲染一次、永不换父；助理面板只提供一个槽位（.asst-slot），窗格层量它的坐标把对话浮上去。
// 工作目录 / 权限 / 系统提示由主进程按 owner 覆盖（main/assistant/startParams.ts），这里传的 cwd 只是占位。
// 开哪一段（存档名、要不要接上次的上下文）由 assistantConv.ts 的纯函数定；这里只管读写本机那两格和开关标签页。
import { useMemo } from 'react'
import { useStore } from '../../store'
import { collectLeaves } from '../../layout'
import type { TermTab } from '../../store/shared'
import { ASSISTANT_POINTER_KEY, newAssistantChatKey, nextPointerFor, parsePointer, planAssistantOpen, type AssistantConvPointer } from './assistantConv.ts'
import { readAssistantCli, writeAssistantCli } from './assistantCli.ts'

export interface AssistantLeafInfo {
  tabId: string
  leafId: string
  incognito: boolean
  /** 这段对话的存档名（旧数据没有） */
  key?: string
  resumeId?: string
  resumeCli?: string
}

/** 在标签页里找助理对话（至多一个）。不是助理的标签页返回 null */
export function findAssistantLeaf(tabs: readonly TermTab[]): AssistantLeafInfo | null {
  for (const t of tabs) {
    for (const l of collectLeaves(t.root)) {
      const p = l.pane
      if (p.kind === 'agent' && p.owner === 'assistant') {
        return { tabId: t.id, leafId: l.id, incognito: p.assistantIncognito === true, key: p.assistantChatKey, resumeId: p.resumeId || undefined, resumeCli: p.resumeCli || undefined }
      }
    }
  }
  return null
}

/** 这个标签页是不是助理的（标签栏、翻标签、状态统计都要把它排除在用户的标签页之外） */
export function isAssistantTab(tab: Pick<TermTab, 'root'>): boolean {
  return collectLeaves(tab.root).some((l) => l.pane.kind === 'agent' && l.pane.owner === 'assistant')
}

export function useAssistantLeaf(): AssistantLeafInfo | null {
  const tabs = useStore((s) => s.tabs)
  return useMemo(() => findAssistantLeaf(tabs), [tabs])
}

// 本机两格（localStorage，跟机器走，同 pickCli 的「上次用的是哪个」）：读写失败一律当没有，不能挡住助理打开
function readPointer(): AssistantConvPointer | null {
  try { return parsePointer(localStorage.getItem(ASSISTANT_POINTER_KEY)) } catch { return null }
}
function writePointer(p: AssistantConvPointer): void {
  try { localStorage.setItem(ASSISTANT_POINTER_KEY, JSON.stringify(p)) } catch { /* 写不进就下次再开新的一段 */ }
}

/** 正在聊的正常对话报回 / 清掉 resumeId 时，把「当前」指针跟上（AssistantPanel 跟着 leaf 调） */
export function syncAssistantPointer(leaf: AssistantLeafInfo | null): void {
  if (!leaf) return
  const next = nextPointerFor(readPointer(), leaf)
  if (next) writePointer(next)
}

let inflight: Promise<void> | null = null

/** 保证有一个助理对话。`incognito` 与现有的不同、`fresh`（新对话）、`open`（从历史里点开一段）：先关掉旧的（关标签页会连会话一起停，
 *  没落盘的记录在对话视图卸载时补写），再开新的。同一时刻只跑一个（面板打开 / 点无痕 / 点新对话连着触发时不会开出两个）。
 *  助理记忆库起不来时抛错，由面板显示「重试」。 */
export function ensureAssistantChat(opts: { incognito?: boolean; fresh?: boolean; open?: AssistantConvPointer } = {}): Promise<void> {
  const run = async (): Promise<void> => {
    const s = useStore.getState()
    const cur = findAssistantLeaf(s.tabs)
    const plan = planAssistantOpen({
      cur: cur ? { incognito: cur.incognito, key: cur.key } : null,
      want: opts,
      pointer: readPointer(),
      newKey: () => newAssistantChatKey(Date.now(), Math.random)
    })
    if (plan.keep) return
    const root = await window.api.assistant.root()
    if (!root) throw new Error('assistant root unavailable')
    // 非无痕才预开记忆（无痕不读不写记忆，别为它建 / 开召回库）
    if (!plan.incognito) void window.api.assistant.warmMemory().catch(() => undefined)
    if (plan.pointer) writePointer(plan.pointer)
    if (cur) s.closeTab(cur.tabId)
    // 接上次的（带 resumeId）按签发者挑 CLI；新的一段才用「⋯ → 用哪个 AI」记下的那个
    const cli = plan.conv.resumeId ? undefined : readAssistantCli()
    await useStore.getState().openAgentPane({
      owner: 'assistant', background: true, projectId: null, cwd: root,
      assistantIncognito: plan.incognito, assistantChatKey: plan.conv.key,
      ...(plan.conv.resumeId ? { resumeId: plan.conv.resumeId, resumeCli: plan.conv.resumeCli } : {}),
      ...(cli ? { cli } : {})
    })
  }
  const prev = inflight ?? Promise.resolve()
  const next = prev.catch(() => undefined).then(run)
  inflight = next.finally(() => { if (inflight === next) inflight = null })
  return next
}
