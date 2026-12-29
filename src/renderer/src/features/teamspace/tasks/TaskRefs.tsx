// 任务里的引用（链接 / 团队卡片）。链接旁显示域名（防「看着像飞书其实不是」）+ 路径，一个小钮复制链接；团队卡片显示卡片标题（找不到时退回「团队卡片」）。
// 传了 open（任务 id / 来自交付还是说明）且有 spaceId 时，链接和团队卡片可点（data-tk-ref-open）：链接交给主进程按（任务, 第几个）取 URL 并再校验后用系统浏览器打开，
// 卡片在画布上居中定位并高亮；没传（时间线里旧轮次的交付引用等）只展示与复制。**渲染层从不直接 openExternal，也不把 URL 传给主进程**（data-tk-ref-link 只是展示锚点）。
import { useEffect, useState } from 'react'
import type { Card } from '../../../../../shared/roomCards.ts'
import type { TaskRef } from '../../../../../shared/roomTasks.ts'
import { useT } from '../../../i18n.ts'
import { CopyIcon, GlobeIcon } from '../../../ui/Icons'
import { useTeamCards } from '../cards/cardsStore.ts'
import { cardTitleOf } from '../cards/TeamCard.tsx'
import { openTaskRef } from './openTaskRef.ts'
import { realRefDeps } from './taskRefDeps.ts'
import { linkHost } from './tasksModel.ts'

function pathOf(url: string): string {
  try { const u = new URL(url); return u.pathname === '/' ? '' : u.pathname } catch { return '' }
}

/** 引用里的卡片 id → 标题；卡片已被撤回 / 还没同步到就是 null */
export function cardRefTitle(cards: readonly Card[], id: string): string | null {
  const c = cards.find((x) => x.id === id)
  return c ? cardTitleOf(c) || null : null
}

/** spaceId 用来查团队卡片标题；不传（或卡片已不在）就显示「团队卡片」。
 *  open 给了（且有 spaceId）才可点开；不给就只展示与复制（时间线旧轮次的交付引用）。
 *  open.seenKey：交付里的第 i 项成功打开后记「已看过」用的键（只给验收人；不给就不记） */
export function TaskRefs({ refs, spaceId, open, onAnchor, hl }: {
  refs: readonly TaskRef[]; spaceId?: string; open?: { taskId: string; from: 'delivery' | 'brief'; seenKey?: (index: number) => string }
  /** 2a：引用行的「批注」——给了才显示（能评论且房主支持 2a） */
  onAnchor?: (index: number) => void
  /** 2a：点引文跳过来时高亮第 hl 个引用 */
  hl?: number
}): JSX.Element | null {
  const t = useT()
  const cards = useTeamCards(spaceId ?? null).cards
  const [copied, setCopied] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const canOpen = !!(open && spaceId)
  const go = (ref: TaskRef, index: number): void => {
    if (!open || !spaceId) return
    setFailed(null)
    void openTaskRef({ spaceId, taskId: open.taskId, from: open.from, index, ref, seenKey: open.seenKey?.(index) }, realRefDeps).then((x) => { if (!x.ok) setFailed(x.why) })
  }
  useEffect(() => {
    if (!copied) return
    const id = setTimeout(() => setCopied(null), 1500)
    return () => clearTimeout(id)
  }, [copied])
  if (refs.length === 0) return null
  return (
    <ul className="tk-refs" data-tk-refs>
      {refs.map((r, i) => (
        <li key={i} className={`tk-ref${hl === i ? ' is-hl' : ''}`} {...(hl === i ? { 'data-tk-hl': '' } : {})}>
          {r.kind === 'link' ? (
            <>
              {canOpen ? (
                <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost tk-lkb" title={r.url} data-tk-ref-link={r.url} data-tk-ref-open onClick={() => go(r, i)}>
                  <GlobeIcon size={12} />
                  <b className="tk-lk-h">{linkHost(r.url)}</b>
                  <span className="tk-lk-p">{pathOf(r.url)}</span>
                </button>
              ) : (
                <span className="tk-lk" title={r.url} data-tk-ref-link={r.url}>
                  <GlobeIcon size={12} />
                  <b className="tk-lk-h">{linkHost(r.url)}</b>
                  <span className="tk-lk-p">{pathOf(r.url)}</span>
                </span>
              )}
              <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" aria-label={t('teamTasks.ref.copy')} data-tip={copied === r.url ? t('teamTasks.ref.copied') : t('teamTasks.ref.copy')}
                onClick={() => { void navigator.clipboard.writeText(r.url).then(() => setCopied(r.url)).catch(() => undefined) }}>
                <CopyIcon size={12} />
              </button>
            </>
          ) : (
            canOpen
              ? <button type="button" className="ui-chip tk-card-chip" data-tk-card-ref={r.cardId} data-tk-ref-open onClick={() => go(r, i)}>{cardRefTitle(cards, r.cardId) ?? t('teamTasks.ref.card')}</button>
              : <span className="ui-chip tk-card-chip" data-tk-card-ref={r.cardId}>{cardRefTitle(cards, r.cardId) ?? t('teamTasks.ref.card')}</span>
          )}
          {onAnchor && <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost tk-ref-anchor" data-tk-anchor-ref={i} onClick={() => onAnchor(i)}>{t('teamTasks.anchor.ref')}</button>}
        </li>
      ))}
      {failed && <li className="tk-go-err" role="alert" data-tk-go-error={failed}>{t('teamTasks.go.openFail', { why: t(`teamTasks.go.why.${failed}` as 'teamTasks.go.why.other') })}</li>}
    </ul>
  )
}
