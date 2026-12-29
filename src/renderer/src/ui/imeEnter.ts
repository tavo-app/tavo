// 单行输入框「回车提交」要不要算数。纯函数、零 import，node --test 直接跑。
//
// 中文 / 日文输入法在选词时，回车的意思是「把拼音/候选词上屏」，不是「提交表单」。
// keydown 在输入法组字期间照样触发，只判 e.key === 'Enter' 的话，用户在昵称框里打「小白」、
// 按回车上屏，拼音 "xiaobai" 会被当成昵称直接存掉（发版前审查 2026-10-04 第 10 条）。
//
// 两道闸都要：
//  · `isComposing`：KeyboardEvent 的标准字段，只在**原生事件**上（React 合成事件没有，要取 e.nativeEvent）
//  · `keyCode === 229`：输入法正在处理这次按键。Safari / 部分输入法在 compositionend 之后才发 keydown，
//    那时 isComposing 已经是 false，只有 229 能认出来（同 agentChat/sendKey.ts 的两道闸）

export interface EnterKeyLike {
  key: string
  keyCode?: number
  isComposing?: boolean
  /** React 的 KeyboardEvent 把原生事件放这里 */
  nativeEvent?: { isComposing?: boolean; keyCode?: number }
}

/** 这次按键是不是输入法在处理（组字中，或刚好是上屏那一下） */
export function isImeComposing(e: EnterKeyLike): boolean {
  return e.isComposing === true || e.keyCode === 229 || e.nativeEvent?.isComposing === true || e.nativeEvent?.keyCode === 229
}

/** 这次按键是不是「用户真的按了回车要提交」：Enter，且不是输入法在处理 */
export function isCommitEnter(e: EnterKeyLike): boolean {
  return e.key === 'Enter' && !isImeComposing(e)  // ime-allow: 本文件就是回车判定的实现（先判组字）
}
