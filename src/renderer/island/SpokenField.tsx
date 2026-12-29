// 边说边改的那个输入框：真输入框负责光标、选字、输入法，字由底下那层照着画 ——
// 输入框自己没法把「还没定稿」的那几个字画成浅色。两层字体、行高、折行规则完全一样，所以一格不差地叠着。
import { useEffect, useLayoutEffect, useRef } from 'react'
import { DROP_TEXT_MAX } from '../../shared/islandDrop.ts'
import { splitInterim } from '../src/features/voice/voicePill'
import { isCommitEnter } from '../src/ui/imeEnter'
import { pieces } from './spokenText.ts'
import type { SpokenText } from './useSpokenText.ts'

const MAX_H = 63 // 三行

/** 第 at 个字在底层里的上下沿 */
function lineAt(box: HTMLElement, at: number): DOMRect | null {
  const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
  let left = at
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const len = n.textContent?.length ?? 0
    if (left <= len && len) {
      const r = document.createRange()
      r.setStart(n, Math.max(0, left - 1)); r.setEnd(n, Math.max(1, left))
      return r.getBoundingClientRect()
    }
    left -= len
  }
  return null
}

export function SpokenField({ spoken, disabled, hint, label }: { spoken: SpokenText; disabled: boolean; hint: string; label: string }): JSX.Element {
  const { doc, typed, moved, hold } = spoken
  const area = useRef<HTMLTextAreaElement>(null)
  const paint = useRef<HTMLDivElement>(null)
  /** 上一次从框里读到 / 写进去的光标：和它一样的变化不是用户点的 */
  const known = useRef<[number, number]>(doc.sel)
  /** 框里现在的字是哪一份 */
  const shown = useRef(doc.text)
  const composing = useRef(false)

  useEffect(() => { area.current?.focus({ preventScroll: true }) }, [])

  useLayoutEffect(() => {
    const t = area.current
    const p = paint.current
    if (!t || !p) return
    t.style.height = `${Math.min(p.scrollHeight, MAX_H)}px`
    const [a, b] = doc.sel
    // 只有听写动过字 / 动过光标才写回去。用户自己选的不写：拖选时框里可能已经选到更远，写回去会把它打断
    const ours = doc.text !== shown.current || known.current[0] !== a || known.current[1] !== b
    shown.current = doc.text
    if (ours && !composing.current) {
      t.setSelectionRange(a, b)
      known.current = [a, b]
      // 字是听写写进来的，框不会自己滚：把说到的那一行露出来
      const r = lineAt(p, b)
      const box = t.getBoundingClientRect()
      if (r && r.bottom > box.bottom) t.scrollTop += r.bottom - box.bottom
      else if (r && r.top < box.top) t.scrollTop -= box.top - r.top
    }
    p.scrollTop = t.scrollTop
  }, [doc])

  useEffect(() => {
    const read = (): void => {
      const t = area.current
      if (!t || composing.current || document.activeElement !== t) return
      const sel: [number, number] = [t.selectionStart, t.selectionEnd]
      if (sel[0] === known.current[0] && sel[1] === known.current[1]) return
      known.current = sel
      moved(sel)
    }
    const up = (): void => { if (composing.current) return; read(); hold(false) }
    document.addEventListener('selectionchange', read)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return () => { document.removeEventListener('selectionchange', read); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); hold(false) }
  }, [moved, hold])

  // 正在说的那几个字：新长出来的尾巴淡入
  const parts = pieces(doc)
  const ghost = parts.filter((x) => x.ghost).at(-1)?.text ?? ''
  const prev = useRef('')
  const [same, fresh] = splitInterim(prev.current, ghost)
  useEffect(() => { prev.current = ghost }, [ghost])
  const last = parts.findLastIndex((x) => x.ghost)

  return (
    <div className="isd-field" data-spot={doc.top}>
      <div className="isd-paint" ref={paint} aria-hidden="true">
        {parts.map((x, i) => !x.ghost ? x.text : (
          <span key={i} className="voice-ghost">{i === last ? <>{same}{fresh && <span key={`${same.length}:${ghost.length}`} className="voice-fresh">{fresh}</span>}</> : x.text}</span>
        ))}
        {'​'}
      </div>
      <textarea ref={area} rows={1} value={doc.text} maxLength={DROP_TEXT_MAX} disabled={disabled} placeholder={hint} aria-label={label} spellCheck={false}
        onChange={(e) => { const t = e.currentTarget; known.current = [t.selectionStart, t.selectionEnd]; shown.current = t.value; typed(t.value, known.current) }}
        onPointerDown={() => hold(true)}
        onCompositionStart={() => { composing.current = true; hold(true) }}
        onCompositionEnd={(e) => { composing.current = false; const t = e.currentTarget; known.current = [t.selectionStart, t.selectionEnd]; shown.current = t.value; typed(t.value, known.current); hold(false) }}
        onScroll={(e) => { if (paint.current) paint.current.scrollTop = e.currentTarget.scrollTop }}
        onKeyDown={(e) => { if (isCommitEnter(e) && !e.shiftKey) { e.preventDefault(); spoken.send() } }} />
    </div>
  )
}
