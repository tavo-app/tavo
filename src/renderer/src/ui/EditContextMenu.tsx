// 输入框右键菜单：应用里所有文本输入框（input / textarea / 对话输入框那种 CodeMirror）右键 →
// 撤销 / 重做 / 剪切 / 复制 / 粘贴 / 全选。「该显示哪几项、点不点得动」的判断在 editMenuModel.ts（纯函数，有单测）。
//
// ── 为什么要自己做 ──────────────────────────────────────────────
// Electron 没有默认的输入框右键菜单：之前在输入框里右键什么都不发生。
// features/canvas/menuOwnership.ts 的 FORM_SELECTOR 注释写着「表单控件：右键要的是复制 / 粘贴」，那句话一直没人兑现。
//
// ── 怎么不和别的右键菜单打架 ─────────────────────────────────────
// 监听挂在 **window 的冒泡阶段**：比 React 的根委托、画布挂在 document 上的那个监听都晚到。
// 所以别处认领了的右键（终端、对话消息、各自 onContextMenu 里 preventDefault 过的）到这里 `defaultPrevented` 已经是真，直接放过；
// 画布对表单控件本来就让给内层（menuOwnership.ts），输入框右键会落到这里。**别改成 capture 阶段**——那样会抢在它们前面。
//
// ── 动作怎么执行 ────────────────────────────────────────────────
// 对话输入框是 CodeMirror，撤销历史是它自己的（原生 undo 对它不起作用）→ 撤销 / 重做 / 全选走 CodeMirror 自己的命令。
// 其余动作（含全部普通 input / textarea，以及 CodeMirror 的剪切 / 复制 / 粘贴）走主进程 `edit:exec`：
// 由 Chromium 对这个页面做真实的编辑动作，粘贴会触发真实的 paste 事件——对话输入框靠它接图片，
// 渲染层读剪贴板文字再硬塞进去的话，菜单粘贴就和 ⌘V 不一样了。
import { useEffect, useRef, useState } from 'react'
import { EditorView } from '@codemirror/view'
import { redo, redoDepth, selectAll, undo, undoDepth } from '@codemirror/commands'
import { CanvasContextMenu, type CanvasMenuItem } from './CanvasContextMenu'
import { editKbd, editMenuRows, isTextInputType, type EditMenuState } from './editMenuModel.ts'
import { t } from '../i18n.ts'
import { IS_MAC } from '../shortcutHit'
import type { EditAction } from '../../../shared/editMenu.ts'

const EDITABLE_SELECTOR = 'input, textarea, [contenteditable="true"], [contenteditable=""], .cm-content'

const LABEL = {
  undo: 'menu.undo',
  redo: 'menu.redo',
  cut: 'menu.cut',
  copy: 'menu.copy',
  paste: 'menu.paste',
  selectAll: 'menu.selectAll'
} as const

/** 右键落点所在的输入框；落在别处返回 null */
function editableOf(target: EventTarget | null): HTMLElement | null {
  const start = target instanceof Element ? target : (target as Node | null)?.parentElement ?? null
  const el = start?.closest(EDITABLE_SELECTOR) as HTMLElement | null
  if (!el) return null
  // 终端里那个藏起来接键盘的 textarea 不是输入框：终端有自己的右键菜单（TerminalView）
  if (el.closest('.xterm')) return null
  if (el instanceof HTMLInputElement) return isTextInputType(el.type) && !el.disabled ? el : null
  if (el instanceof HTMLTextAreaElement) return el.disabled ? null : el
  return el
}

const cmViewOf = (el: HTMLElement): EditorView | null => {
  const root = el.closest('.cm-editor') as HTMLElement | null
  return root ? EditorView.findFromDOM(root) : null
}

/** 原生输入框的撤销 / 重做栈有没有东西（Chromium 自己维护，只有它答得出来） */
const canExec = (cmd: 'undo' | 'redo'): boolean => {
  try {
    return document.queryCommandEnabled(cmd)
  } catch {
    return true
  }
}

async function probe(el: HTMLElement): Promise<{ state: EditMenuState; view: EditorView | null }> {
  const [text, hasImage] = await Promise.all([
    window.api.clipboard.readText().catch(() => ''),
    window.api.clipboard.hasImage().catch(() => false)
  ])
  const view = cmViewOf(el)
  if (view) {
    return {
      view,
      state: {
        editable: view.state.facet(EditorView.editable) && !view.state.readOnly,
        secret: false,
        hasSelection: view.state.selection.ranges.some((r) => !r.empty),
        hasContent: view.state.doc.length > 0,
        canUndo: undoDepth(view.state) > 0,
        canRedo: redoDepth(view.state) > 0,
        // 对话输入框接图片（paste 事件）；普通输入框只吃文字
        canPaste: text.length > 0 || hasImage
      }
    }
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    // type=number / email 的 selectionStart 是 null：退回看页面选区
    const hasSelection =
      el.selectionStart !== null && el.selectionEnd !== null
        ? el.selectionStart !== el.selectionEnd
        : (window.getSelection()?.toString().length ?? 0) > 0
    return {
      view: null,
      state: {
        editable: !el.readOnly,
        secret: el instanceof HTMLInputElement && el.type === 'password',
        hasSelection,
        hasContent: el.value.length > 0,
        canUndo: canExec('undo'),
        canRedo: canExec('redo'),
        canPaste: text.length > 0
      }
    }
  }
  const sel = window.getSelection()
  return {
    view: null,
    state: {
      editable: el.isContentEditable,
      secret: false,
      hasSelection: !!sel && !sel.isCollapsed && el.contains(sel.anchorNode),
      hasContent: (el.textContent ?? '').length > 0,
      canUndo: canExec('undo'),
      canRedo: canExec('redo'),
      canPaste: text.length > 0 || hasImage
    }
  }
}

async function run(action: EditAction, el: HTMLElement, view: EditorView | null): Promise<void> {
  // 菜单（keepFocus）本来就不抢焦点；这里再保一道，免得动作落到别的元素上
  if (view) view.focus()
  else el.focus({ preventScroll: true })
  if (view && (action === 'undo' || action === 'redo' || action === 'selectAll')) {
    ;(action === 'undo' ? undo : action === 'redo' ? redo : selectAll)(view)
    return
  }
  await window.api.edit.exec(action)
}

export function EditContextMenu(): JSX.Element | null {
  const [menu, setMenu] = useState<{ x: number; y: number; items: CanvasMenuItem[] } | null>(null)

  useEffect(() => {
    const onCtx = (e: MouseEvent): void => {
      if (e.defaultPrevented) return // 别处（终端 / 对话消息 / 各自的菜单）已经认领
      const el = editableOf(e.target)
      if (!el) return
      e.preventDefault() // 必须同步压：下面的读剪贴板是异步的
      const { clientX: x, clientY: y } = e
      void probe(el).then(({ state, view }) => {
        const rows = editMenuRows(state)
        if (!rows.length) return
        setMenu({
          x,
          y,
          items: rows.map(
            (r): CanvasMenuItem =>
              'sep' in r
                ? { sep: true, label: '', onClick: () => {} }
                : {
                    label: t(LABEL[r.action]),
                    kbd: editKbd(r.action, IS_MAC),
                    disabled: !r.enabled,
                    onClick: () => void run(r.action, el, view)
                  }
          )
        })
      })
    }
    window.addEventListener('contextmenu', onCtx)
    return () => window.removeEventListener('contextmenu', onCtx)
  }, [])

  // 菜单开着时按 Esc：只关菜单，不再传给输入框。行内改名框（项目名 / 文件名）按 Esc 是「放弃改名」，
  // 用户只是想收起菜单，不该把改到一半的名字一起丢掉。关菜单本身是 CanvasContextMenu 里 useDismiss 做的；
  // 这里只负责把事件拦在 window 捕获阶段。
  // **监听必须挂一次、靠 ref 判断菜单开没开，不能写成「菜单开了才挂」**：useDismiss 的监听先跑、关菜单会让 React 在同一次事件里
  // 同步重渲染（离散事件优先级，监听返回后的微任务里就提交），依赖 menu 的 effect 在这时被清掉——
  // DOM 规定分发过程中被移除的监听不再执行，后挂的这一个就永远轮不到。启动时挂的这个排在所有后挂的前面。
  const openRef = useRef(false)
  openRef.current = !!menu
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (openRef.current && e.key === 'Escape') e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  return menu ? <CanvasContextMenu x={menu.x} y={menu.y} items={menu.items} keepFocus onClose={() => setMenu(null)} /> : null
}
