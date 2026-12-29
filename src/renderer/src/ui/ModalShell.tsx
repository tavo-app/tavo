import { useRef, type HTMLAttributes, type MouseEvent, type ReactNode, type Ref, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { PopExit } from './PopExit'
import { useDialogEscape } from './useDialogEscape.ts'
import { useFocusTrap } from './useFocusTrap.ts'

// 带遮罩的模态弹窗共用的那套机制（2026-12-15，降熵 W3-3）。**只管机制，不管外观**：
//   · 传送到 body（画布节点 / 面板都在带 transform 的容器里），外面包一层 PopExit 接弹层动效契约
//   · 盒子带 role="dialog" aria-modal="true" tabIndex=-1 data-esc-claim（画布的「Esc 退出最大化」只认这个属性）
//   · 焦点圈 useFocusTrap：开时落到 initialFocus，Tab 不出圈，关时还给打开它的控件
//   · Esc 走 useDialogEscape：只关最上面一层，上面压着菜单 / 确认框时让给它们
//   · 默认点遮罩关、在盒子里按下不冒泡到遮罩（在弹窗里按下拖到遮罩上松手不算点外面）
// 遮罩与盒子的类名、data-*、aria-label 等由使用处经 mask / box 原样传入；传了自己的 onMouseDown 就照它的来
//（看板的遮罩要先判 target、有的弹窗忙的时候不让关），显式传 undefined = 这一层不要默认处理。
// 新写带遮罩的弹窗用它，别再照抄一份 createPortal + PopExit + 两个钩子。

type Attrs = HTMLAttributes<HTMLElement> & { [key: `data-${string}`]: string | number | boolean | undefined }

export interface ModalShellProps {
  onClose: () => void
  /** 遮罩那层 div 的属性（className、data-*、onMouseDown…） */
  mask?: Attrs
  /** 盒子的属性（className、aria-label / aria-labelledby、data-*…） */
  box?: Attrs
  /** 盒子用哪个标签，默认 div */
  as?: 'div' | 'section'
  /** 开时焦点落到盒子里第一个匹配它的元素；不给就落到第一个可聚焦的 */
  initialFocus?: string
  /** 使用处也要拿盒子元素时传（比如要在里面 querySelector） */
  boxRef?: RefObject<HTMLElement>
  children?: ReactNode
}

export function ModalShell({ onClose, mask, box, as: Box = 'div', initialFocus, boxRef, children }: ModalShellProps): JSX.Element {
  const own = useRef<HTMLElement>(null)
  const ref = boxRef ?? own
  useFocusTrap(ref, initialFocus)
  useDialogEscape(ref, onClose)
  const maskDown = (e: MouseEvent<HTMLElement>): void => { e.stopPropagation(); onClose() }
  const boxDown = (e: MouseEvent<HTMLElement>): void => e.stopPropagation()
  return createPortal(
    <PopExit>
      <div onMouseDown={maskDown} {...mask}>
        <Box ref={ref as Ref<never>} role="dialog" aria-modal="true" tabIndex={-1} data-esc-claim="" onMouseDown={boxDown} {...box}>
          {children}
        </Box>
      </div>
    </PopExit>,
    document.body
  )
}
