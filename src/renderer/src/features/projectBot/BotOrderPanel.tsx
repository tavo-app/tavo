import { useState } from 'react'
import type { BotRunKey } from '../../../../shared/projectBot'
import { useT, locale } from '../../i18n'
import { useStore } from '../../store'
import { FolderIcon, InfoIcon, ListIcon } from '../../ui/Icons'
import { BotPortrait } from './BotPortrait'
import { showBotEntry } from './entry'
import { valueOf, errorKey } from './botReplies'
import { useRequest } from '../../ui/effects'
import './projectBot.css'
export function BotOrderPanel({ order, frameId }: { order: BotRunKey; frameId?: string }): JSX.Element {
  const t = useT(),
    { projectId, botId, runId } = order
  const [more, setMore] = useState(false)
  const project = useStore((s) => s.projects.find((x) => x.id === projectId))
  const read = useRequest(project ? JSON.stringify([projectId, botId, runId]) : null, async () => {
    const [v, r] = await Promise.all([
      window.api.projectBots.open({ projectId, botId }),
      window.api.projectBots.readRun({ projectId, botId, runId })
    ])
    return { v: valueOf(v), r: valueOf(r) }
  })
  const data = read.data
  const err = read.error && !read.loading ? errorKey(read.error) : null
  if (!project || err)
    return (
      <section className="pbot-pane" role="alert">
        {t(err ?? 'teamUi.bot.errGone')}
        {project && (
          <button className="ui-btn" onClick={() => read.reload()}>
            {t('teamUi.bot.retry')}
          </button>
        )}
      </section>
    )
  if (!data)
    return (
      <section className="pbot-pane" role="status">
        {t('teamUi.bot.loading')}
      </section>
    )
  const { v, r } = data,
    b = v.identity
  return (
    <section className="pbot-pane" data-bot-panel={runId} aria-label={t('settings.pane.kind.botOrder')}>
      <header className="pbot-heading">
        <BotPortrait projectId={projectId} bot={b} />
        <div className="pbot-names">
          <small>{t('teamUi.bot.coordinator')}</small>
          <strong>{b.name}</strong>
        </div>
        <button
          type="button"
          className="ui-btn ui-btn--sm ui-btn--ghost"
          aria-expanded={more}
          onClick={() => setMore((x) => !x)}
        >
          <InfoIcon size={14} />
          {t(more ? 'teamUi.bot.hideProfile' : 'teamUi.bot.profile')}
        </button>
      </header>
      {more && (
        <dl className="pbot-profile">
          <dt>{t('teamUi.bot.mission')}</dt>
          <dd>{b.mission || t('teamUi.bot.notSet')}</dd>
          <dt>{t('teamUi.bot.engine')}</dt>
          <dd>{b.coordinatorCliId}</dd>
          <dt>{t('teamUi.bot.briefLabel')}</dt>
          <dd>{v.projectBrief || t('teamUi.bot.notSet')}</dd>
        </dl>
      )}
      <article className="ui-card pbot-order">
        <div className="pbot-overline">
          <ListIcon size={14} />
          {t('teamUi.bot.order')}
          <span className="pbot-pill">
            {t(r.evidence === 'unbound' ? 'teamUi.bot.notDispatched' : 'teamUi.bot.recheck')}
          </span>
        </div>
        <h2>{r.title}</h2>
        <div className="pbot-meta">
          <FolderIcon size={14} />
          <span>{project.name}</span>
          <span aria-hidden="true">·</span>
          <time>{new Date(r.createdAt).toLocaleDateString(locale())}</time>
        </div>
      </article>
      <footer>
        <button type="button" className="ui-btn ui-btn--sm" onClick={() => showBotEntry({ projectId, botId, frameId })}>
          {t('teamUi.bot.browseHistory')}
        </button>
      </footer>
    </section>
  )
}
