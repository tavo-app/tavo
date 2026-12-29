// 画布空白处右键「放一张便签」的草稿卡：挂在 TeamCardLayer 的 .team-card-world 里，位置 = 草稿的世界坐标（左上角就是点击点）。
// 按屏幕尺寸恒定显示（transform: scale(1/镜头缩放)，起点在左上角），所以缩小到 <0.5 也是完整输入框。
// 发布：⌘/Ctrl+Enter 或失焦（有字）；放弃：Esc 或失焦（没字）。失败 → 草稿留着，卡下一行原因。
// 不对 pointerdown 调 preventDefault（会让共用拖拽收不到 mouse 事件）：点草稿卡自己的边靠 tabIndex=-1 把焦点留在卡内，失焦判断看 relatedTarget。
import { useLayoutEffect, useRef, useState } from 'react'
import { useStore } from '../../../store'
import { useT } from '../../../i18n.ts'
import { isCommitEnter } from '../../../ui/imeEnter.ts'
import { Notice } from '../../../ui/Notice'
import { cpLen, textLimit } from '../../../../../shared/roomCards.ts'
import { Avatar } from '../TeamStack.tsx'
import { authorLabel, type Perspective } from './cardsModel.ts'
import { CARD_W, ensureVisibleDelta, worldToScreen } from './cardLayout.ts'
import { colorOfCard } from './TeamCard.tsx'
import { clearNoteDraft, shouldPostOnBlur } from './noteDraftStore.ts'
import { errorText, publishCard } from './teamCardOps.ts'

export function TeamNoteDraft({ spaceId, world, perspective, hostName }: { spaceId: string; world: { x: number; y: number }; perspective: Perspective; hostName: string }): JSX.Element {
  const t = useT()
  const k = useStore((s) => s.canvas.viewport.scale)
  const [text, setText] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const finished = useRef(false)
  const busy = useRef(false)
  const lim = textLimit('note')
  const me = { authorId: perspective.authorId, authorName: '', id: '', kind: 'note' as const, title: '', text: '', createdAt: 0, updatedAt: 0, rev: 0 }
  const color = colorOfCard(me)
  const name = authorLabel(me, perspective, hostName, t('teamCards.you'))

  // 挂载后：聚焦 + 靠边平移（只动镜头，不动草稿的世界坐标）
  useLayoutEffect(() => {
    taRef.current?.focus({ preventScroll: true })
    const root = rootRef.current
    const viewportEl = document.querySelector('.canvas-viewport') as HTMLElement | null
    if (!root || !viewportEl) return
    const origin = viewportEl.getBoundingClientRect()
    const rect = root.getBoundingClientRect()
    const vp = useStore.getState().canvas.viewport
    const tl = worldToScreen(world, origin, vp)
    const box = { x: tl.x - origin.left, y: tl.y - origin.top, w: rect.width, h: rect.height }
    const { dx, dy } = ensureVisibleDelta(box, { w: origin.width, h: origin.height }, { top: 8, right: 16, bottom: 80, left: 8 })
    if (dx || dy) useStore.getState().setViewport({ ...vp, x: vp.x + dx, y: vp.y + dy }, { glide: true })
  }, [world.x, world.y]) // eslint-disable-line react-hooks/exhaustive-deps

  const post = async (): Promise<void> => {
    if (finished.current || busy.current) return
    const body = text.trim()
    if (!body) { finished.current = true; clearNoteDraft(); return }
    busy.current = true; setErr(null)
    const r = await publishCard(spaceId, { kind: 'note', title: '', text: body }, world)
    busy.current = false
    if (r.ok) { finished.current = true; clearNoteDraft() } else setErr(errorText(r.error))
  }
  const discard = (): void => { finished.current = true; clearNoteDraft() }

  return (
    <div
      ref={rootRef}
      className={`ui-card ui-card--compact ui-card--raised team-card team-draft ts-c-${color}`}
      style={{ left: world.x, top: world.y, width: CARD_W, transform: `scale(${1 / k})` }}
      data-team-draft
      tabIndex={-1}
      role="group"
      aria-label={t('teamCards.draft.aria')}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => { e.stopPropagation() }}
      onBlur={(e) => { if (shouldPostOnBlur(!!rootRef.current?.contains(e.relatedTarget as Node | null), document.hasFocus())) void post() }}
    >
      <div className="team-card-top team-draft-top">
        <Avatar m={{ name, color, online: true }} size="sm" presence={false} />
        <span className="team-card-who">{name}</span>
        <span className="ui-chip">{t('teamCards.kind.note')}</span>
        <span className="team-card-time">{t('teamCards.draft')}</span>
      </div>
      <textarea
        ref={taRef}
        className={`ui-input team-draft-ta${cpLen(text) > lim ? ' is-error' : ''}`}
        rows={4}
        value={text}
        placeholder={t('teamCards.draft.ph')}
        aria-label={t('teamCards.draft.aria')}
        onChange={(e) => { setText(e.target.value); setErr(null) }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); discard() }
          else if (isCommitEnter(e) && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void post() }
        }}
      />
      {err ? <Notice tone="error" data-team-comp-err>{err}</Notice> : <div className="team-draft-hint">{t('teamCards.draft.hint')}</div>}
    </div>
  )
}
