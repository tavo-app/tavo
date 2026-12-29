// 代发确认卡「改一下」的草稿（审查 I2）：编辑开关和改过的字分开存。
// 原来一个 edit 状态两用，「改好了」把它清成 null，点发送就把助理的原话（连同用户删掉的那一行）发了出去。
// 纯函数，零 React（sendCardDraft.test.ts 按点击顺序走一遍）。

export interface DraftState {
  /** 输入框开着没有 */
  editing: boolean
  /** 用户改过的字；null = 从没打开过输入框 */
  draft: string | null
}

export const DRAFT0: DraftState = { editing: false, draft: null }

/** 「改一下」/「改好了」：打开时先放上次的草稿（没有就放卡上原文），收起时草稿留着 */
export function toggleEditing(s: DraftState, cardText: string): DraftState {
  return s.editing ? { editing: false, draft: s.draft } : { editing: true, draft: s.draft ?? cardText }
}

export function typeDraft(s: DraftState, text: string): DraftState {
  return { ...s, draft: text }
}

/** 只读时卡上显示的：改过就显示改过的（就是要发的那段） */
export function shownText(s: DraftState, cardText: string): string {
  return s.draft ?? cardText
}

/** 点发送时带给主进程的改动：和卡上原文不一样才带（输入框开着没收也算） */
export function sendPayload(s: DraftState, cardText: string): string | undefined {
  return s.draft !== null && s.draft !== cardText ? s.draft : undefined
}

/** 改成了空白：发送按钮置灰 */
export function draftBlocked(s: DraftState): boolean {
  return s.draft !== null && !s.draft.trim()
}
