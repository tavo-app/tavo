import { useEffect, useRef, type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode } from 'react'
import { CloseIcon } from './Icons'
import { NOTICE_GLYPH, noticeRole, type NoticeGlyph, type NoticeRole, type NoticeTone } from './noticeModel.ts'

const PATHS: Readonly<Record<NoticeGlyph, JSX.Element>> = {
  'circle-x': <><circle cx="12" cy="12" r="9" /><path d="M9 9l6 6M15 9l-6 6" /></>,
  triangle: <><path d="M12 4 21 19.5H3Z" /><path d="M12 10v4M12 17h.01" /></>,
  'circle-i': <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>,
  'circle-dot': <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" /></>
}

export function NoticeGlyphIcon({ tone, size = 14 }: { tone: NoticeTone; size?: number }): JSX.Element {
  return (
    <svg className="ui-note-i" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[NOTICE_GLYPH[tone]]}
    </svg>
  )
}

type DivProps = Omit<HTMLAttributes<HTMLDivElement>, 'role' | 'children'>
/** 给了 onDismiss 就在最后出一个 × 图标按钮；dismissLabel 是它的读屏名（组件不带文案）——联合类型强制两者同给同不给。
 *  × 带 `data-note-dismiss`：调用方要「替用户点 ×」（如 Esc 先收提示条）就认它，别认「动作区第一颗按钮」——`actions` 排在 × 前面 */
type DismissProps = { onDismiss: () => void; dismissLabel: string } | { onDismiss?: undefined; dismissLabel?: undefined }

export function Notice({ tone, role, children, actions, onDismiss, dismissLabel, reveal, className, ...rest }: DivProps & DismissProps & {
  tone: NoticeTone
  role?: NoticeRole
  children: ReactNode
  /** 行尾的动作按钮（重试 / 复制文字 / 知道了…），调用方给完整的按钮 */
  actions?: ReactNode
  /** 出现或这个值变化时滚进视野（block: nearest）：失败提示在长页面顶部、用户在底部点的按钮时用；传失败对象本身即可；依赖按引用比较，调用方必须传稳定引用（state 里的对象），别每次渲染 new 一个，否则每次渲染都会滚动 */
  reveal?: unknown
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { if (reveal) ref.current?.scrollIntoView({ block: 'nearest' }) }, [reveal])
  return (
    <div ref={ref} {...rest} className={`ui-note ui-note--${tone}${className ? ` ${className}` : ''}`} role={noticeRole(tone, role)}>
      <NoticeGlyphIcon tone={tone} />
      <div className="ui-note-b">{children}</div>
      {(actions || onDismiss) && (
        <div className="ui-note-a">
          {actions}
          {onDismiss && <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" aria-label={dismissLabel} data-note-dismiss="" onClick={onDismiss}><CloseIcon size={12} /></button>}
        </div>
      )}
    </div>
  )
}

/** 纯 icon 形态：空间紧的地方（提交钮旁、列表头）只放一个 icon。descId 给了就多渲染一个 hidden 说明节点，旁边的控件 aria-describedby 指向它 */
export function NoticeIcon({ tone, text, descId, className, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'type'> & {
  tone: NoticeTone; text: string; descId?: string
}): JSX.Element {
  return (
    <>
      <button type="button" {...rest} className={`ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost ui-note-ic ui-note-ic--${tone}${className ? ` ${className}` : ''}`}
        aria-label={text} data-tip={text}><NoticeGlyphIcon tone={tone} /></button>
      {descId && <span id={descId} hidden>{text}</span>}
    </>
  )
}
