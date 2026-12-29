
export interface SendKeyEvent {
  key: string
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
  altKey?: boolean
  /** 输入法组合中。**这一位缺了就会误发**，调用方必须从原生事件取 */
  isComposing?: boolean
  /** 229 = 输入法正在处理这次按键。isComposing 是规范信号，229 兜底
   *  （回车直接发送之后误发代价变大，两道闸都要；ComposerInput 的捕获阶段也是两个都认） */
  keyCode?: number
}

function composing(e: SendKeyEvent): boolean {
  return e.isComposing === true || e.keyCode === 229
}

/**
 * 这次按键是不是「发送」：裸 Enter（或 ⌘+Enter）。
 * 带 Ctrl / Shift / Alt 的回车是换行；组合期间的任何键都不是发送。
 */
export function isSendKey(e: SendKeyEvent): boolean {
  if (composing(e)) return false // 输入法在选词，回车是确认候选，不是发送
  if (e.key !== 'Enter') return false  // ime-allow: 上一行已先判组字（双闸），这里只是键值比较
  return !e.ctrlKey && !e.shiftKey && !e.altKey
}

/** 这次按键是不是「换行」：Ctrl / Shift / Alt + Enter。编辑器据此自己插入换行 */
export function isNewlineKey(e: SendKeyEvent): boolean {
  if (composing(e)) return false
  return e.key === 'Enter' && !e.metaKey && (e.ctrlKey === true || e.shiftKey === true || e.altKey === true)  // ime-allow: 上一行已先判组字（双闸），这里只是键值比较
}

/**
 * 这次按键要不要阻止默认行为。
 *
 * 发送时要挡 —— 否则编辑器会顺手插一个换行，发完输入框里留一个空行。
 */
export function shouldPreventDefault(e: SendKeyEvent): boolean {
  return isSendKey(e)
}

/** 输入框提示语里那半句。两处输入框共用，免得一处改了另一处忘了。 */
export const SEND_HINT = 'Enter 发送，Shift/Ctrl+Enter 换行' // i18n-allow: 仅测试引用；界面用词典键 chat.send.hint
