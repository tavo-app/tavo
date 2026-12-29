// src/renderer/src/ui/InlineNameInput.tsx
// 行内改名输入框。非受控（输入框自己持有当前值）。
// 站点只给 initial / onCommit / onCancel（和可选的 blur / max / persistent），不再碰 e.key。
import { useEffect, useRef, type InputHTMLAttributes, type KeyboardEvent } from 'react'
import { useInlineEdit, type UseInlineEditOptions } from './useInlineEdit.ts'

type Passthrough = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  | 'value'
  | 'defaultValue'
  | 'onChange'
  | 'onBlur'
  | 'onFocus'
  | 'onKeyDown'
  | 'onCompositionStart'
  | 'onCompositionEnd'
  | 'autoFocus'
  | 'max'
  | 'onCancel'
>

export interface InlineNameInputProps extends UseInlineEditOptions, Passthrough {
  /** 进入编辑时的名字 */
  initial: string
  /** 站点自己的按键处理（比如 stopPropagation，不让按键冒到别的快捷键上）；先于状态机执行 */
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void
  /** 默认挂载即聚焦；灯箱标题那种要用户自己点进去的传 false */
  autoFocus?: boolean
  /** 聚焦时是否全选。**默认不全选**：旧站点大多只有 autoFocus，「在原文上追加修改」的场景（待办文本、条目标题）
   *  一打字就整段被替换是行为变化（评审 #21）；原来就全选的站点显式传 true */
  selectAll?: boolean
}

export function InlineNameInput({
  initial,
  onCommit,
  onCancel,
  blur,
  max,
  persistent,
  onKeyDown,
  autoFocus = true,
  selectAll = false,
  ...rest
}: InlineNameInputProps): JSX.Element {
  const ref = useRef<HTMLInputElement>(null)
  const h = useInlineEdit({ initial, onCommit, onCancel, blur, max, persistent })
  useEffect(() => {
    const el = ref.current
    if (!el || !autoFocus) return
    el.focus()
    if (selectAll) el.select()
  }, [autoFocus, selectAll])
  return (
    <input
      spellCheck={false}
      {...rest}
      ref={ref}
      type="text"
      defaultValue={initial}
      onBlur={h.onBlur}
      onCompositionStart={h.onCompositionStart}
      onCompositionEnd={h.onCompositionEnd}
      onKeyDown={(e) => {
        onKeyDown?.(e)
        h.onKeyDown(e)
      }}
    />
  )
}
