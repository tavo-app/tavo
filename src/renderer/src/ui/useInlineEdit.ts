// src/renderer/src/ui/useInlineEdit.ts
// 把 inlineEdit 状态机接到一个 <input> 上。站点不再自己写 onKeyDown / onBlur：回车、Esc、失焦、输入法
// 全部在状态机里判，站点只说「提交什么、取消什么」。规则与实测依据见 ui/inlineEdit.ts 头部。
import { useCallback, useEffect, useRef, type CompositionEvent, type FocusEvent, type KeyboardEvent } from 'react'
import { clampName, normalizeName, NAME_MAX_GRAPHEMES } from '../../../shared/names.ts'
import { INITIAL_EDIT, step, type BlurPolicy, type EditEvent, type EditState } from './inlineEdit.ts'

export interface UseInlineEditOptions {
  /** 进入编辑时的名字。提交的值（归一化后）与它相同 = 没改，走 onCancel 而不是 onCommit——
   *  存量的超长名字打开编辑框、什么都不改再失焦，不会被悄悄截到 100（评审 #3）。不给就不做这个比较 */
  initial?: string
  /** 提交。value 已过 clampName（归一化 + 字素上限），可能是空串——空值怎么处理由站点决定 */
  onCommit: (value: string) => void
  onCancel: () => void
  /** 普通失焦怎么办：commit（默认，沿用现状「失焦即提交」）| cancel（改磁盘名的地方） */
  blur?: BlurPolicy
  /** 上限（字素）；默认 NAME_MAX_GRAPHEMES，传 Infinity 表示不限（待办文本、磁盘名不归「名字上限」管） */
  max?: number
  /** 提交 / 取消之后输入框仍然留着（灯箱标题那种）：状态机重新开始，下一次编辑照常能提交 */
  persistent?: boolean
}

export interface InlineEditHandlers {
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void
  onBlur: (e: FocusEvent<HTMLInputElement>) => void
  onCompositionStart: (e: CompositionEvent<HTMLInputElement>) => void
  onCompositionEnd: (e: CompositionEvent<HTMLInputElement>) => void
}

export function useInlineEdit(opts: UseInlineEditOptions): InlineEditHandlers {
  const state = useRef<EditState>(INITIAL_EDIT)
  const latest = useRef(opts)
  latest.current = opts

  // 每次挂载都重新开始；卸载 = 不提交（编辑中节点被关了不该落一个名字）。
  // 应用里没有用 StrictMode；万一开了（挂载 → 卸载 → 再挂载），卸载那下把状态置成 done，再挂载时必须重置，否则开发期编辑框是死的。
  useEffect(() => {
    state.current = INITIAL_EDIT
    return () => {
      state.current = step(state.current, { type: 'unmount' }).state
    }
  }, [])

  const dispatch = useCallback((ev: EditEvent, native?: { preventDefault(): void }, input?: HTMLInputElement): void => {
    const r = step(state.current, ev)
    state.current = r.state
    const { effect } = r
    if (effect.kind === 'none') return
    // 窗口失活时拉丁拼音被强行结束：保持编辑态，只把输入框里的值改回组字前（不提交、不取消）
    if (effect.kind === 'restore') {
      if (input) input.value = effect.value
      return
    }
    if (effect.preventDefault) native?.preventDefault()
    const o = latest.current
    if (effect.kind === 'commit') {
      // 强制结束丢掉了组字内容：输入框里显示的也要跟着改回去。灯箱标题那种一直挂着的框，不改的话拼音还留在框里，
      // 下次点进去再点走，就把拼音提交了（评审 #7）。所有模式都写，没有副作用
      if (input && input.value !== effect.value) input.value = effect.value
      if (o.initial !== undefined && normalizeName(effect.value) === normalizeName(o.initial)) o.onCancel()
      else o.onCommit(clampName(effect.value, o.max ?? NAME_MAX_GRAPHEMES))
    } else o.onCancel()
    if (o.persistent) state.current = INITIAL_EDIT
  }, [])

  return {
    onKeyDown: (e) =>
      dispatch(
        {
          type: 'keydown',
          key: e.key,
          value: e.currentTarget.value,
          keyCode: e.keyCode,
          isComposing: e.nativeEvent.isComposing,
          nativeEvent: e.nativeEvent
        },
        e
      ),
    // event.timeStamp 与 compositionend 同一个时间基准；document.hasFocus() 为假 = 整个窗口失活（⌘Tab 等）
    onBlur: (e) =>
      dispatch(
        {
          type: 'blur',
          at: e.timeStamp,
          value: e.currentTarget.value,
          windowFocused: document.hasFocus(),
          policy: latest.current.blur ?? 'commit'
        },
        undefined,
        e.currentTarget
      ),
    onCompositionStart: (e) => dispatch({ type: 'compositionstart', value: e.currentTarget.value }),
    onCompositionEnd: (e) => {
      dispatch({ type: 'compositionend', at: e.timeStamp, data: e.data })
      // compositionend 所在的任务结束时发 taskEnd：之后到达的 blur 不再算「同一个任务」（不依赖时间戳，评审 #15）
      window.setTimeout(() => dispatch({ type: 'taskEnd' }), 0)
    }
  }
}
