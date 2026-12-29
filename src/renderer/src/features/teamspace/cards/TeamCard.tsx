// 一张团队卡片（便签 / 项目引用 / 对话摘要）。纯展示 + 手势回调：位置由 TeamCardLayer 给，拖动 / 菜单也交给它。
// 外观依据 docs/reports/2026-11-02-team-content-demo.html（.tc-card）。卡片只存纯文字，渲染时一律当文本（不走 Markdown / HTML）。
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Card } from '../../../../../shared/roomCards.ts'
import { useT } from '../../../i18n.ts'
import { MoreIcon } from '../../../ui/Icons'
import { Avatar } from '../TeamStack.tsx'
import { MEMBER_COLORS, type MemberColor } from '../teamViewModel.ts'
import { authorColor, authorLabel, canWithdrawCard, canEditCard, cloneCommand, relTime, type Perspective } from './cardsModel.ts'
import { CARD_W } from './cardLayout.ts'
import { HOST_AUTHOR_ID } from '../../../../../shared/roomCards.ts'
import './teamCards.css'

export interface TeamCardProps {
  card: Card
  mini: boolean
  x: number
  y: number
  perspective: Perspective
  hostName: string
  now: number
  born: boolean
  selected: boolean
  onDragStart: (e: React.PointerEvent, card: Card) => void
  onMenu: (e: React.MouseEvent, card: Card) => void
  onSelect: (id: string) => void
  onHeight: (id: string, h: number) => void
}

/** 房主恒为 amber；其余按作者哈希落到另外三种成员色（与头像叠同一批颜色，不新造） */
export const colorOfCard = (c: Card): MemberColor => (c.authorId === HOST_AUTHOR_ID ? 'amber' : MEMBER_COLORS[1 + (authorColor(c) % 3)])

/** 标题缺省时（便签可以没有标题）用正文首行，缩小模式下也有字可显示 */
export const cardTitleOf = (c: Card): string => c.title || c.text.split('\n')[0] || ''
/** 没标题时首行已当标题用，正文只剩其余行 */
export const cardBodyOf = (c: Card): string => (c.title ? c.text : c.text.split('\n').slice(1).join('\n').trim())

function TeamCardInner(p: TeamCardProps): JSX.Element {
  const { card: c, perspective: persp } = p
  const t = useT()
  const ref = useRef<HTMLElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [overflow, setOverflow] = useState(false)
  const [copied, setCopied] = useState(false)
  useEffect(() => { if (!copied) return; const id = setTimeout(() => setCopied(false), 1500); return () => clearTimeout(id) }, [copied])
  // 拉取到本地：idle → pending → 'ok'（短暂）或具体错误码（稍长，给够时间读完人话原因）
  type FetchState = 'idle' | 'pending' | 'ok' | 'bad-input' | 'no-match' | 'fetch-failed'
  const [fetchState, setFetchState] = useState<FetchState>('idle')
  useEffect(() => {
    if (fetchState === 'idle' || fetchState === 'pending') return
    const id = setTimeout(() => setFetchState('idle'), fetchState === 'ok' ? 1500 : 4000)
    return () => clearTimeout(id)
  }, [fetchState])

  // 超过 6 行才出现「展开」；缩小模式下正文隐藏，不量
  useLayoutEffect(() => {
    const b = bodyRef.current
    if (b && !p.mini && !expanded) setOverflow(b.scrollHeight > b.clientHeight + 1)
    const el = ref.current
    if (el && !p.mini) p.onHeight(c.id, el.offsetHeight)
  }, [c.id, c.rev, p.mini, expanded]) // eslint-disable-line react-hooks/exhaustive-deps -- 只在内容版本 / 缩小模式 / 展开变化时重量（以前每次渲染都量，拖动时 N 张卡一起量）

  const color = colorOfCard(c)
  const name = authorLabel(c, persp, p.hostName, t('teamCards.you'))
  const rel = relTime(c.updatedAt || c.createdAt, p.now)
  const relText = rel.unit === 'now' ? t('teamCards.time.now') : t(`teamCards.time.${rel.unit}` as 'teamCards.time.min', { n: rel.n })
  const canMenu = canWithdrawCard(persp, c) || canEditCard(persp, c)
  const title = cardTitleOf(c)
  const body = cardBodyOf(c)
  const proj = c.kind === 'project' ? c.project : undefined
  const remote = proj?.remote
  const copy = (): void => {
    if (!remote) return
    void navigator.clipboard.writeText(cloneCommand(remote)).then(() => setCopied(true)).catch(() => undefined)
  }
  const branch = proj?.branch
  const fetchToLocal = (): void => {
    if (!remote || !branch || fetchState === 'pending') return
    setFetchState('pending')
    void window.api.room.projectRefFetch(remote, branch).then(
      (r) => setFetchState(r.ok ? 'ok' : r.error),
      () => setFetchState('fetch-failed')
    )
  }
  const stop = (e: React.PointerEvent): void => e.stopPropagation()

  return (
    <article
      ref={ref}
      className={`team-card ui-card ui-card--compact ui-card--raised ts-c-${color}${p.mini ? ' is-mini' : ''}${p.born ? ' is-born' : ''}${p.selected ? ' is-selected' : ''}`}
      data-card-id={c.id}
      data-kind={c.kind}
      style={{ left: p.x, top: p.y, width: CARD_W }}
      onPointerDown={(e) => { if (e.button === 0) p.onSelect(c.id) }}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); p.onMenu(e, c) }}
    >
      <header className="team-card-top" onPointerDown={(e) => { if (e.button === 0 && !(e.target as HTMLElement).closest('button')) p.onDragStart(e, c) }}>
        <Avatar m={{ name, color, online: true }} size="sm" presence={false} />
        <span className="team-card-who">{name}</span>
        <span className="ui-chip">{t(`teamCards.kind.${c.kind}` as 'teamCards.kind.note')}</span>
        <span className="team-card-time">{relText}</span>
        <span className="team-card-grow" />
        {canMenu && (
          <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost team-card-menu" aria-label={t('teamCards.menu.aria')} onPointerDown={stop}
            onClick={(e) => { e.stopPropagation(); p.onMenu(e, c) }}>
            <MoreIcon size={14} />
          </button>
        )}
      </header>
      <div className="team-card-title">{title}</div>
      {proj && (proj.branch || proj.commit) && (
        <div className="team-card-meta">{[proj.branch, proj.commit?.slice(0, 7)].filter(Boolean).join(' · ')}</div>
      )}
      {body ? (
        <>
          <div ref={bodyRef} className={`team-card-body${expanded ? ' is-expanded' : ''}`}>{body}</div>
          {(overflow || expanded) && (
            <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost team-card-more" onPointerDown={stop} onClick={() => setExpanded((v) => !v)}>
              {t(expanded ? 'teamCards.less' : 'teamCards.more')}
            </button>
          )}
        </>
      ) : null}
      {proj && (() => {
        const fetchErr = fetchState === 'idle' || fetchState === 'pending' || fetchState === 'ok' ? null : fetchState
        const fetchErrText = fetchErr ? t(`teamCards.fetchErr.${fetchErr}` as 'teamCards.fetchErr.no-match') : null
        return (
          <div className="team-card-foot">
            <span className="team-card-git" title={remote ?? t('teamCards.noRemoteHint')}>{remote ?? t('teamCards.noRemote')}</span>
            <button type="button" className="ui-btn ui-btn--sm" disabled={!remote} title={remote ? undefined : t('teamCards.noRemoteHint')} onPointerDown={stop} onClick={copy}>
              {copied ? t('teamCards.copied') : t('teamCards.copyClone')}
            </button>
            <button type="button" className="ui-btn ui-btn--sm" disabled={!remote || !branch || fetchState === 'pending'}
              title={fetchErrText ?? (!remote ? t('teamCards.noRemoteHint') : !branch ? t('teamCards.noBranchHint') : undefined)}
              onPointerDown={stop} onClick={fetchToLocal}>
              {fetchState === 'pending' ? t('teamCards.fetching') : fetchState === 'ok' ? t('teamCards.fetched') : fetchErrText ?? t('teamCards.fetch')}
            </button>
          </div>
        )
      })()}
      {c.kind === 'chat' && c.title && (
        <div className="team-card-foot"><span className="team-card-src">{t('teamCards.fromChat', { title: c.title })}</span></div>
      )}
    </article>
  )
}

export const TeamCard = memo(TeamCardInner)
