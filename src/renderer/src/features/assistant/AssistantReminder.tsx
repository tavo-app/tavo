// 个人助理对话里的提醒卡（v2 V4，D16A；卡片视觉 v2，2026-10-23，demo docs/prototypes/2026-10-23-assistant-cards.html）：
// 对话卡片家族（.chat-card：提亮层 + 渐变发丝线 + 内高光 + 一档投影；眉标、状态胶囊、胶囊按钮都是 chatCard.css 的），版式方正——
//   第一行：左「提醒」，右状态胶囊（叫法与色调同定时任务面板的 stateBadge：待启用 / 已启用 / 已暂停 / 已停止 / 运行中）；
//   名字；时间信息是卡内子块里的「标签 · 值」两行（reminderFacts）；
//   动作行：左边收回（不要 / 暂停 / 取消），右边继续（改时间 · 启用 / 重新启用 / 保存）。
// 普通画板对话照旧是通用的定时任务卡（features/schedule/ScheduleCard.tsx），这张只在助理里（toolCards.tsx 按 assistant 分流）。
// 数据以主进程的视图为准（同 ScheduleCard，按任务 id 找，不信工具输出的文字）；**启用只由人点**，AI 没有入口。
// 改时间 = schedule:setWhen（只改 when；改了按 updateTask 的规矩退回草稿，要再点启用）：一次性的改日期时间，每天 / 每周的改时刻，间隔的改间隔。
import { useMemo, useState } from 'react'
import { useT } from '../../i18n.ts'
import { ClockIcon } from '../../ui/Icons'
import { useLang, useNow } from '../schedule/ScheduleParts'
import { stateBadge } from '../schedule/scheduleFormat.ts'
import { useScheduleView } from '../schedule/scheduleStore'
import type { When } from '../../../../shared/schedule.ts'
import { reminderFacts } from './reminderFacts.ts'
import './assistant.css'

/** 编辑框里的值：一次性 = 'YYYY-MM-DDTHH:MM'，每天 / 每周 = 'HH:MM'，间隔 = '30m' 这类 */
function editValueOf(w: When): string {
  return w.kind === 'interval' ? w.every : w.at
}
function whenWith(w: When, v: string): When {
  if (w.kind === 'once') return { kind: 'once', at: v }
  if (w.kind === 'interval') return { kind: 'interval', every: v.trim() }
  return w.kind === 'daily' ? { kind: 'daily', at: v, ...(w.days ? { days: w.days } : {}) } : { kind: 'weekly', at: v, days: w.days }
}

export function AssistantReminderCard({ taskId }: { taskId: string }): JSX.Element | null {
  const t = useT()
  const lang = useLang()
  const now = useNow()
  const view = useScheduleView()
  const task = useMemo(() => view?.tasks.find((x) => x.id === taskId) ?? null, [view, taskId])
  const [edit, setEdit] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const eyebrow = <span className="chat-card-eyebrow"><ClockIcon size={14} /><span className="chat-card-eyebrow-text">{t('assistant.remind.kind')}</span></span>
  if (!view) return null
  if (!task) {
    return (
      <div className="chat-card is-quiet asst-remind is-gone" data-remind={taskId}>
        <div className="chat-card-top">{eyebrow}<span className="chat-card-status" data-status="hollow"><i aria-hidden="true" />{t('assistant.remind.stGone')}</span></div>
        <p className="asst-remind-gone">{t('assistant.remind.gone')}</p>
      </div>
    )
  }

  const act = async (fn: () => Promise<{ ok: boolean }>, bad: string, after?: () => void): Promise<void> => {
    setBusy(true)
    setNote(null)
    try { const r = await fn(); if (r.ok) after?.(); else setNote(bad) } catch { setNote(bad) } finally { setBusy(false) }
  }
  const api = window.api.schedule
  const badge = stateBadge(task)
  const facts = reminderFacts(task, now, lang, t)
  const off = task.state !== 'active'
  const btn = (label: string, kind: 'primary' | 'secondary' | 'ghost', onClick: () => void, disabled = busy): JSX.Element => (
    <button type="button" className={`chat-card-btn is-${kind}`} disabled={disabled} onClick={onClick}>{label}</button>
  )

  return (
    <div className="chat-card asst-remind" data-remind={taskId} data-state={task.state}>
      <div className="chat-card-top">
        {eyebrow}
        <span className="chat-card-status" data-status={badge.tone} data-tip={task.state === 'broken' ? t('schedule.brokenTip', { n: task.limits.failStop }) : undefined}>
          <i aria-hidden="true" />{t(badge.key)}
        </span>
      </div>
      <div className="chat-card-title asst-remind-name">{task.name}</div>
      <dl className="asst-facts">
        {facts.map((f) => (
          <div key={f.key} className="asst-fact" data-fact={f.key} data-warn={f.warn ? '' : undefined}>
            <dt>{f.label}</dt>
            <dd>
              {edit !== null && f.edit ? (
                <>
                  {f.prefix && <span className="asst-fact-pre">{f.prefix}</span>}
                  <input className="ui-input asst-remind-input" type={f.edit} value={edit} aria-label={t('assistant.remind.timeAria')}
                    placeholder={f.edit === 'text' ? t('assistant.remind.everyPh') : undefined} onChange={(e) => setEdit(e.target.value)} />
                </>
              ) : f.value}
            </dd>
          </div>
        ))}
      </dl>
      {edit !== null && <p className="asst-remind-hint">{t('assistant.remind.editHint')}</p>}
      {edit !== null ? (
        <div className="asst-foot">
          {btn(t('assistant.remind.cancel'), 'ghost', () => { setEdit(null); setNote(null) }, false)}
          <div className="asst-foot-r">
            {btn(t('assistant.remind.save'), 'primary', () => void act(() => api.setWhen(task.id, whenWith(task.when, edit)), t('assistant.remind.badTime'), () => setEdit(null)), busy || !edit.trim())}
          </div>
        </div>
      ) : !task.running && (
        <div className="asst-foot">
          {off
            ? btn(t('assistant.remind.drop'), 'ghost', () => void act(() => api.delete(task.id), t('assistant.err.default')))
            : btn(t('assistant.remind.pause'), 'ghost', () => void act(() => api.pause(task.id), t('assistant.err.default')))}
          <div className="asst-foot-r">
            {btn(t('assistant.remind.edit'), 'secondary', () => { setNote(null); setEdit(editValueOf(task.when)) })}
            {off && btn(t(task.state === 'broken' ? 'assistant.remind.reEnable' : 'assistant.remind.enable'), 'primary', () => void act(() => api.enable(task.id), t('assistant.err.default')))}
          </div>
        </div>
      )}
      {note && <div className="asst-err" role="alert">{note}</div>}
    </div>
  )
}
