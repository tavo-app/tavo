// 记忆页「经历」：召回库里宿主自动记的派工 / 交付 / 验收 / 你说过的话，只读。一条一行（图标说类型、悬停有字），按天分组，点开看全文；同时只开一条。
import { useId } from 'react'
import { useLang, useT } from '../../i18n.ts'
import type { MemoryEpisodeView } from '../../../../shared/assistantMemory.ts'
import { localeOf } from '../../../../shared/i18n/index.ts'
import { ArrowRightIcon, CheckIcon, ClockIcon, FileIcon, HandInIcon, ListIcon, MessageIcon, UndoIcon } from '../../ui/Icons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { dayLabel } from '../teamspace/tasks/timelineModel.ts'
import { episodeDays, episodeRow, lookLabel, type EpisodeDay, type EpisodeLook } from './episodeRows.ts'

const ICON: Record<EpisodeLook, typeof MessageIcon> = {
  say: MessageIcon, assign: ArrowRightIcon, deliver: HandInIcon, accept: CheckIcon, reject: UndoIcon, doc: FileIcon, brief: ClockIcon, note: ListIcon
}

export function EpisodeList({ episodes, now, open, onOpen }: { episodes: readonly MemoryEpisodeView[]; now: number; open: string | null; onOpen: (key: string | null) => void }): JSX.Element {
  const t = useT(), lang = useLang(), id = useId()
  const dayText = (d: EpisodeDay): string =>
    d.day === 'today' || d.day === 'yesterday' ? t(`teamTasks.day.${d.day}`) : d.day === 'unknown' ? t('assistant.mem.noTime') : dayLabel(d.at, now, lang).date
  const clock = new Intl.DateTimeFormat(localeOf(lang), { hour: '2-digit', minute: '2-digit', hour12: false })
  return (
    <>
      {episodeDays(episodes, now).map((d) => (
        <section key={d.key} className="mem-day" aria-label={dayText(d)}>
          <h4 className="mem-day-h">{dayText(d)}</h4>
          <ul className="mem-list">
            {d.items.map((ep) => {
              const r = episodeRow(t, ep), Icon = ICON[r.look], on = open === ep.key, label = lookLabel(t, r.look, ep.kind), panel = `${id}-${ep.key}`
              return (
                // key 用这一行自己的 id（同 slug 可能多行）；定位钩子只给同 slug 里最新那行
                <li key={ep.key} className="mem-item" data-open={on || undefined} data-mem-key={ep.newest ? ep.id : undefined}>
                  <button type="button" className="mem-row" aria-expanded={on} aria-controls={panel} onClick={() => onOpen(on ? null : ep.key)}>
                    <span className="mem-ic" data-tone={r.tone} role="img" aria-label={label} data-tip={label}><Icon size={14} /></span>
                    <b className="mem-who" dir="auto">{r.name}</b>
                    <span className="mem-line" dir="auto">{r.text}</span>
                    {d.day !== 'unknown' && <time className="mem-meta" dateTime={ep.at}>{clock.format(new Date(ep.at))}</time>}
                  </button>
                  <MotionDisclosure open={on} id={panel}>
                    <div className="mem-full">
                      <p className="mem-episode-text" dir="auto">{r.text}</p>
                      {r.branch && <p className="mem-why">{t('assistant.mem.branch', { branch: r.branch })}</p>}
                    </div>
                  </MotionDisclosure>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </>
  )
}
