import { createContext, type RefObject } from 'react'

export interface ComposerPopoverSlots {
  leading: RefObject<HTMLDivElement | null>
  actions: RefObject<HTMLDivElement | null>
  setTitle: (title: string | null) => void
  /** 关掉这个弹层（选完模型就收起，不用用户到外面点） */
  close: () => void
}

export const ComposerPopoverContext = createContext<ComposerPopoverSlots | null>(null)
