// 团队面板里的「内容」区（成员名单之后）：标题行「内容 · N 张」+「＋ 内容」、最近 3 条（点一条镜头居中到那张卡）。
// 仅查看视角没有「＋ 内容」，仍显示计数；房主离线时按钮置灰并说明。
// 点「＋ 内容」在本区内联展开三个种类（便签 / 项目引用 / 对话摘要），选一个就收起面板并开对应弹层。
// 不用 CanvasContextMenu：从面板里弹出的菜单层级压不过面板（会被盖在下面）。
import { hostLabelOf } from './teamViewModel.ts'
import { useState } from 'react'
import type { CardKind } from '../../../../shared/roomCards.ts'
import { useT } from '../../i18n.ts'
import { PlusIcon } from '../../ui/Icons'
import { Notice } from '../../ui/Notice'
import { useRoomStatusSnapshot } from './roomStatusStore.ts'
import { authorLabel, canPublish, canPublishNow, perspectiveOf, relTime } from './cards/cardsModel.ts'
import { cardTitleOf } from './cards/TeamCard.tsx'
import { useTeamCards } from './cards/cardsStore.ts'
import { openComposer } from './cards/composerStore.ts'
import { focusCard } from './cards/cardFocus.ts'
import './cards/teamCards.css'

export function TeamContentSection({ spaceId, onClose }: { spaceId: string; onClose: () => void }): JSX.Element | null {
  const t = useT()
  const [kinds, setKinds] = useState(false)
  const st = useRoomStatusSnapshot()
  const persp = perspectiveOf(spaceId, st)
  const { cards } = useTeamCards(persp ? spaceId : null)
  if (!persp) return null
  const hostName = hostLabelOf(st?.joined.find((j) => j.spaceId === spaceId), t)
  const pub = canPublish(persp)
  const now = Date.now()
  const recent = [...cards].sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt)).slice(0, 3)
  return (
    <>
      <div className="ts-eyebrow ts-content-h" data-team-content>
        <span>{t('teamCards.section', { n: cards.length })}</span>
        {pub && (
          <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-team-action="add-content" disabled={!canPublishNow(persp)}
            title={canPublishNow(persp) ? undefined : t('teamCards.add.offline')}
            aria-expanded={kinds}
            onClick={() => setKinds((v) => !v)}>
            <PlusIcon size={12} />{t('teamCards.add')}
          </button>
        )}
      </div>
      {kinds && pub && canPublishNow(persp) && (
        <div role="menu" aria-label={t('teamCards.add.menuAria')} data-team-kinds>
          {(['note', 'project', 'chat'] as CardKind[]).map((k) => (
            <button key={k} type="button" role="menuitem" className="sp-row" data-team-add-kind={k}
              // 面板先收起再开弹层：面板层级压得住弹层
              onClick={() => { setKinds(false); onClose(); openComposer({ spaceId, kind: k }) }}>
              <span className="sp-row-main"><span className="sp-row-name">{t(`teamCards.add.${k}` as 'teamCards.add.note')}</span></span>
            </button>
          ))}
        </div>
      )}
      {!canPublishNow(persp) && pub && <Notice tone="warn" role="status" className="ts-pop-note" data-team-cards-offline>{t('teamCards.add.offline')}</Notice>}
      {recent.map((c) => {
        const rel = relTime(c.updatedAt || c.createdAt, now)
        const relText = rel.unit === 'now' ? t('teamCards.time.now') : t(`teamCards.time.${rel.unit}` as 'teamCards.time.min', { n: rel.n })
        return (
          <button key={c.id} type="button" className="sp-row" data-team-content-row={c.id} onClick={() => { onClose(); focusCard(spaceId, c.id) }}>
            <span className="sp-row-main">
              <span className="sp-row-name">{cardTitleOf(c)}</span>
              <span className="sp-row-sub">{authorLabel(c, persp, hostName, t('teamCards.you'))} · {t(`teamCards.kind.${c.kind}` as 'teamCards.kind.note')} · {relText}</span>
            </span>
          </button>
        )
      })}
      {cards.length > 3 && <div className="ts-content-more">{t('teamCards.section.more', { n: cards.length - 3 })}</div>}
    </>
  )
}
