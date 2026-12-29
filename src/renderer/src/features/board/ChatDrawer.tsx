// 右侧对话窗（看板与时间线共用）。这里只画外壳：标题条 + 空槽位；真对话由 PaneLayer 量着 .board-slot 浮上来（不换父容器、不重挂）。
// 所以动画要外壳和真窗格两边同时播：同一组 translate / clip-path 关键帧，PaneLayer 量的是排版位置（slotRect），不受影响。
import { useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { liveLeaves } from '../../store/boardSlice.ts'
import { overlayOwnsKeyboard } from '../../store/overlayKeyboard'
import { workbenchModalOpen } from '../../ui/workbenchModal'
import { isImeComposing } from '../../ui/imeEnter.ts'
import { useOnElement, useSubscription } from '../../ui/effects.ts'
import { CloseIcon, MaximizeIcon, RestoreIcon } from '../../ui/Icons'
import { SwapIcon } from '../../ui/motion/SwapIcon.tsx'
import { ConversationRow } from '../../ui/ConversationRow'
import { motionTokens } from '../canvas/bornMotion.ts'
import { slotRect } from '../workspace/slotRect.ts'
import { boardDragging } from './boardDrag.ts'
import type { BoardChat } from './boardTree.ts'
import { useChatLook } from './useChatLook.tsx'

export function useBoardWins(): string[] {
  const wins = useStore((s) => s.boardWins), tabs = useStore((s) => s.tabs)
  return liveLeaves(wins, tabs)
}

const still = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches
const winOf = (leafId: string): HTMLElement | null => document.querySelector(`.board-win[data-win="${CSS.escape(leafId)}"]`)
const paneOf = (leafId: string): HTMLElement | null => document.querySelector(`.pane-layer [data-leaf-id="${CSS.escape(leafId)}"]`)
function play(leafId: string, k: PropertyIndexedKeyframes, o: KeyframeAnimationOptions): void {
  winOf(leafId)?.animate(k, o)
  // 真窗格要等 PaneLayer 量完槽位才现身，那是同一次提交里的下一步；微任务排在它后面、画面更新之前
  queueMicrotask(() => paneOf(leafId)?.animate(k, o))
}

/** 收起（不给 = 全部）。先一起滑出去，再从 store 里拿掉 */
export function closeBoardWins(leafId?: string): void {
  const { boardWins, tabs, closeBoardWin } = useStore.getState(), wins = liveLeaves(boardWins, tabs)
  const going = leafId ? wins.filter((x) => x === leafId) : wins, drawer = document.querySelector<HTMLElement>('.board-drawer')
  if (!going.length || still() || !drawer) { closeBoardWin(leafId); return }
  const all = going.length === wins.length, stage = drawer.closest('[data-board-stage]')
  const k = all ? { translate: ['0 0', `${drawer.offsetWidth + 24}px 0`] } : { opacity: [1, 0] }
  const o: KeyframeAnimationOptions = { duration: motionTokens().med, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' } // 同 --ease-in
  if (all) stage?.setAttribute('data-closing', '')
  const running = going.flatMap((id) => [winOf(id), paneOf(id)]).flatMap((el) => (el ? [el.animate(k, o)] : []))
  setTimeout(() => {
    going.forEach((id) => useStore.getState().closeBoardWin(id))
    // 等 React 把窗格藏好再撤动画：先撤会闪回原位一帧；不撤的话同一个窗格到别的视图里还停在屏幕外
    requestAnimationFrame(() => { stage?.removeAttribute('data-closing'); running.forEach((a) => a.cancel()) })
  }, motionTokens().med)
}

/** 点对话以外任何地方就收起，铺在视图的根上。用 click 不用 pointerdown：按下去可能是要拖。
 *  菜单、提示条挂在别处，不经过这里；按下之后挪开过的（平移时间轴、画日程）不算点 */
export function useClickAway(): { onPointerDownCapture: (e: ReactPointerEvent) => void; onClick: (e: ReactMouseEvent) => void } {
  const from = useRef({ x: 0, y: 0 })
  return {
    onPointerDownCapture: (e) => { from.current = { x: e.clientX, y: e.clientY } },
    onClick: (e) => {
      const at = e.target as Element
      if (e.detail && Math.hypot(e.clientX - from.current.x, e.clientY - from.current.y) > 4) return
      if (e.currentTarget.contains(at) && !at.closest('.board-drawer, [data-keep-open], [data-key], input')) closeBoardWins()
    }
  }
}

const onKey = (emit: (e: KeyboardEvent) => void): (() => void) => {
  window.addEventListener('keydown', emit)
  return () => window.removeEventListener('keydown', emit)
}

export function ChatDrawer({ chats, pathOf, onGrab }: {
  chats: readonly BoardChat[]
  pathOf: (c: BoardChat) => string
  onGrab?: (e: ReactPointerEvent, c: BoardChat) => void
}): JSX.Element {
  const tr = useT(), wins = useBoardWins(), look = useChatLook()
  const [wide, setWide] = useState(false)
  if (wide && !wins.length) setWide(false)
  const box = useRef<HTMLElement>(null)
  const last = useRef(new Map<string, ReturnType<typeof slotRect>>())

  // 新开的滑进来；留下的从原来的位置和大小长过去
  useOnElement(box, (el) => {
    const old = last.current, now = new Map([...el.querySelectorAll<HTMLElement>('.board-win')].map((w) => [w.dataset.win!, slotRect(w)]))
    last.current = now
    if (still()) return
    const { ease, slow, med } = motionTokens()
    for (const [id, n] of now) {
      const o = old.get(id)
      if (!old.size) play(id, { translate: [`${el.offsetWidth + 24}px 0`, '0 0'] }, { duration: slow, easing: ease })
      else if (!o) play(id, { opacity: [0, 1], translate: ['0 12px', '0 0'] }, { duration: med, easing: ease })
      else if (o.left !== n.left || o.top !== n.top || o.w !== n.w || o.h !== n.h) {
        play(id, {
          translate: [`${o.left - n.left}px ${o.top - n.top}px`, '0 0'],
          clipPath: [`inset(0 ${Math.max(0, n.w - o.w)}px ${Math.max(0, n.h - o.h)}px 0 round 20px)`, 'inset(0 0 0 0 round 20px)']
        }, { duration: slow, easing: ease })
      }
    }
  }, { key: wins.join('|') + wide })

  useSubscription(wins.length ? onKey : null, (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || isImeComposing(e) || boardDragging()) return
    if (overlayOwnsKeyboard(useStore.getState()) || workbenchModalOpen()) return
    // 对话里的 Esc 是「打断」、终端里是给程序的，输入框里是取消，都不归这里
    if ((e.target as Element | null)?.closest?.('.pane, input, textarea, [contenteditable="true"], [role="menu"]')) return
    e.preventDefault()
    closeBoardWins(wins.at(-1))
  })

  return (
    <aside className="board-drawer" ref={box} data-wide={wide || undefined} data-n={wins.length} aria-label={tr('board.win.region')}>
      {wins.map((id) => {
        const c = chats.find((x) => x.leafId === id)
        return (
          <section key={id} className="board-win" data-win={id}>
            <ConversationRow
              fit density="drawer" className="board-win-hd" as="div"
              rootProps={{ onPointerDown: (e) => { if (c && !(e.target as Element).closest('button')) onGrab?.(e as ReactPointerEvent, c) } }}
              {...(c ? look(c) : { status: null })}
              title={c?.title ?? tr('board.chat')}
              titleExtra={c && <span className="board-win-path">{pathOf(c)}</span>}
              trailing={<>
                <button type="button" className="ui-btn ui-btn--icon ui-btn--sm" aria-label={tr(wide ? 'board.win.restore' : 'board.win.expand')} data-tip={tr(wide ? 'board.win.restore' : 'board.win.expand')} onClick={() => setWide(!wide)}>
                  <SwapIcon id={wide ? 'r' : 'm'}>{wide ? <RestoreIcon size={14} /> : <MaximizeIcon size={14} />}</SwapIcon>
                </button>
                <button type="button" className="ui-btn ui-btn--icon ui-btn--sm" aria-label={tr('board.win.close')} data-tip={tr('board.win.close')} onClick={() => closeBoardWins(id)}><CloseIcon size={14} /></button>
              </>}
            />
            {/* 保持空的：PaneLayer 量它的位置，加内边距或内容都会让真窗格错位 */}
            <div className="board-slot" data-leaf={id} />
          </section>
        )
      })}
    </aside>
  )
}
