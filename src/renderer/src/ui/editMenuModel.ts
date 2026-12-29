// 输入框右键菜单：「显示哪几项、各自点不点得动」的纯判断。**不碰 DOM、不碰 store**，node --test 直接测
// （DOM 那一半——找右键落在哪个输入框、读选区——在 EditContextMenu.tsx，只有真机验得到）。
//
// 菜单长这样（同 macOS / Windows 的标准文本框菜单，也是 Chrome / VS Code 里输入框的那一套）：
//   可编辑：撤销 · 重做 ── 剪切 · 复制 · 粘贴 ── 全选
//   只读  ：复制 · 全选
import type { EditAction } from '../../../shared/editMenu.ts'

export interface EditMenuState {
  /** 目标能不能改。false = 只读输入框，只给复制 / 全选 */
  editable: boolean
  /** 密码框：不许复制 / 剪切（系统原生菜单也是这样） */
  secret: boolean
  hasSelection: boolean
  /** 里面有没有任何内容；全空时「全选」置灰 */
  hasContent: boolean
  canUndo: boolean
  canRedo: boolean
  /** 剪贴板里有没有这个输入框能粘的东西 */
  canPaste: boolean
}

export type EditMenuRow = { sep: true } | { action: EditAction; enabled: boolean }

export function editMenuRows(s: EditMenuState): EditMenuRow[] {
  const copy: EditMenuRow = { action: 'copy', enabled: s.hasSelection && !s.secret }
  const all: EditMenuRow = { action: 'selectAll', enabled: s.hasContent }
  if (!s.editable) {
    // 只读且什么都做不了（空的、没选中）：不弹一个全灰的菜单
    if (!copy.enabled && !all.enabled) return []
    return [copy, all]
  }
  return [
    { action: 'undo', enabled: s.canUndo },
    { action: 'redo', enabled: s.canRedo },
    { sep: true },
    { action: 'cut', enabled: s.hasSelection && !s.secret },
    copy,
    { action: 'paste', enabled: s.canPaste },
    { sep: true },
    all
  ]
}

/** 右边那列快捷键提示。macOS 用 ⌘ 符号，Windows 写 Ctrl+ —— 重做两个平台的惯例键不一样 */
export function editKbd(action: EditAction, isMac: boolean): string {
  const key = { undo: 'Z', redo: 'Z', cut: 'X', copy: 'C', paste: 'V', selectAll: 'A' }[action]
  if (isMac) return (action === 'redo' ? '⇧⌘' : '⌘') + key
  if (action === 'redo') return 'Ctrl+Y'
  return 'Ctrl+' + key
}

/** `<input>` 里哪些类型算「输入框」：文本、搜索、网址、邮箱、电话、数字、密码，以及没写 type 的。
 *  按钮 / 勾选 / 单选 / 滑块 / 颜色 / 文件 / 日期时间这些不是——它们右键没有编辑菜单可言 */
const NOT_TEXT_INPUT = new Set([
  'button', 'checkbox', 'radio', 'range', 'color', 'file', 'submit', 'reset', 'image', 'hidden',
  'date', 'time', 'datetime-local', 'month', 'week'
])
export function isTextInputType(type: string | null | undefined): boolean {
  return !NOT_TEXT_INPUT.has((type ?? 'text').toLowerCase())
}
