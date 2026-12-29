// 管理面板与对话确认卡共用的零件：状态点、一句话摘要、主控件、··· 菜单、详情、运行记录、动作。
// 信息精简：常驻只有名称 / 状态点 / 一句话 / 一个主控件，其余折进详情与 ···（设计稿 docs/prototypes/schedule-card-v3.html）。
// 数据来自主进程推送的视图（TaskView）；所有动作都是对主进程 IPC 的一次调用——渲染层不改任何任务字段。
import { useEffect, useMemo, useState } from 'react'
import { nextFires, type RunSummary, type TaskView } from '../../../../shared/schedule.ts'
import { agentDisplayName } from '../../../../shared/agentDisplayName.ts'
import { useLang as useUiLang, useT } from '../../i18n.ts'
import { ClockIcon, FolderOpenIcon, MoreIcon, PlayIcon, TrashIcon } from '../../ui/Icons'
import { HelpTip } from '../../ui/HelpTip.tsx'
import { PopExit } from '../../ui/PopExit.tsx'
import { durationMsg, lastMsg, soonMsg, stateBadge, summaryLead, whenMsg, type Lang } from './scheduleFormat.ts'
import { useStore } from '../../store'
import { markReportsRead, useScheduleReports } from '../assistant/assistantReports.ts'
import { requestAssistantFile } from '../assistant/assistantUi.ts'
import { reportOfRun } from '../assistant/reportsFacts.ts'
import './schedule.css'

export function useLang(): Lang {
  const l = useUiLang()
  return l === 'en' ? 'en' : 'zh'
}

/** 每分钟刷新一次「下次 / 上次」里的相对日期 */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(t) }, [])
  return now
}

/** 状态点 + 至多两个字。常态（已启用）只有一个绿点，文字收进悬停提示与 aria-label */
export function StateDot({ task }: { task: Pick<TaskView, 'state' | 'running'> }): JSX.Element {
  const tr = useT()
  const b = stateBadge(task)
  const label = tr(b.key)
  const quiet = !task.running && task.state === 'active'
  return (
    <span className="sch-st" data-status={b.tone} {...(quiet ? { 'aria-label': label, 'data-tip': label } : {})}>
      <i aria-hidden="true" />{quiet ? null : label}
    </span>
  )
}

/** 卡片第二行的一句话：「工作日 09:00 · 首次 / 下次 明天 09:00」。成功不说话；失败 / 跳过才带一段染色的「上次」；
 *  偏离安全默认（可改文件、联网）时加一小段琥珀色提醒；停止时整句变红 */
export function Summary({ task }: { task: TaskView }): JSX.Element {
  const tr = useT()
  const lang = useLang()
  const now = useNow()
  if (task.state === 'broken') return <span className="sch-sum-txt is-bad" data-tip={tr('schedule.brokenTip', { n: task.limits.failStop })}>{tr('schedule.sum.broken', { n: task.failStreak || task.limits.failStop })}</span>
  const lead = summaryLead(task, now, lang, tr)
  const bad = !!task.last && !(task.last.kind === 'ran' && task.last.outcome === 'ok')
  let lastTxt = ''
  if (bad && task.last) {
    const wm = whenMsg(task.last.at, now, task.tz, lang)
    const lm = lastMsg(task.last, tr(wm.key, wm.params))
    lastTxt = tr(lm.key, lm.params)
  }
  return (
    <span className="sch-sum-txt" data-tip={task.tz}>
      {lead.join(' · ')}
      {lastTxt && <span className="is-bad"> · {lastTxt}</span>}
      {task.perm !== 'observe' && <span className="is-warn" data-tip={tr('schedule.perm.taskdirTip')}> · {tr('schedule.sum.write')}</span>}
      {task.network && <span className="is-warn" data-tip={tr('schedule.d.networkOn')}> · {tr('schedule.sum.net')}</span>}
    </span>
  )
}

/** 唯一要人做决定的那一个控件：草稿 / 已停止是主按钮，已启用 / 已暂停是开关，运行中没有 */
export function PrimaryControl({ task, act, compact }: { task: TaskView; act: ReturnType<typeof useTaskActions>; compact?: boolean }): JSX.Element | null {
  const tr = useT()
  if (task.running) return null
  if (task.state === 'draft' || task.state === 'broken') {
    return (
      <button type="button" className={`chat-card-btn is-sm is-primary${compact ? ' sch-btn-compact' : ''}`} disabled={act.busy} onClick={act.toggle}>
        {tr(task.state === 'broken' ? 'schedule.act.reEnable' : 'schedule.act.enable')}
      </button>
    )
  }
  const on = task.state === 'active'
  return (
    <button
      type="button" role="switch" aria-checked={on} aria-label={tr(on ? 'schedule.act.pause' : 'schedule.act.enable')}
      className={`sch-switch${on ? ' on' : ''}`} disabled={act.busy} data-tip={tr(on ? 'schedule.act.pause' : 'schedule.act.enable')} onClick={act.toggle}
    ><i /></button>
  )
}

/** ··· 菜单：试跑一次（低频且会花一次额度）/ 运行记录 / 打开任务文件夹 / 删除（点两次） */
export function TaskMenu({ task, act, onRuns, trigger = 'ghost' }: { task: TaskView; act: ReturnType<typeof useTaskActions>; onRuns(): void; trigger?: 'ghost' | 'icon' }): JSX.Element {
  const tr = useT()
  const [menu, setMenu] = useState(false)
  return (
    <span className="sch-menu-wrap">
      <button
        type="button" className={trigger === 'icon' ? 'sch-icon-btn ui-btn ui-btn--icon ui-btn--sm' : 'chat-card-btn is-sm is-ghost is-icon'}
        data-tip={tr('schedule.act.more')} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)}
      ><MoreIcon size={14} /></button>
      {menu && (
        <PopExit><div className="sch-menu" role="menu" onMouseLeave={() => setMenu(false)}>
          <button type="button" role="menuitem" disabled={act.busy || task.running} onClick={() => { act.runNow(); setMenu(false) }}><PlayIcon size={12} />{tr('schedule.act.trial')}</button>
          <button type="button" role="menuitem" onClick={() => { onRuns(); setMenu(false) }}><ClockIcon size={12} />{tr('schedule.act.runs')}</button>
          <button type="button" role="menuitem" onClick={() => { act.folder(); setMenu(false) }}><FolderOpenIcon size={12} />{tr('schedule.act.folder')}</button>
          <button type="button" role="menuitem" className="is-danger" onClick={act.remove}><TrashIcon size={12} />{tr(act.confirmDelete ? 'schedule.act.deleteConfirm' : 'schedule.act.delete')}</button>
        </div></PopExit>
      )}
    </span>
  )
}

export function Details({ task }: { task: TaskView }): JSX.Element {
  const tr = useT()
  const now = useNow()
  const lang = useLang()
  const cliName = agentDisplayName(task.cli)
  const nexts = task.state === 'broken' ? [] : nextFires(task, now, 3)
  const [briefBusy, setBriefBusy] = useState(false)
  // 助手简报开关：花一点额度，所以只有人点才改（AI 的工具改不了）；主进程改完会推回新视图
  const toggleBrief = (): void => { setBriefBusy(true); void window.api.schedule.setBrief(task.id, !task.brief).finally(() => setBriefBusy(false)) }
  return (
    <>
      <dl className="sch-details chat-card-kv">
        {nexts.length > 0 && (
          <div><dt>{tr('schedule.d.next3')}</dt><dd className="sch-nexts">{nexts.map((n) => { const m = soonMsg(n, now, task.tz, lang); return <span key={n}>{tr(m.key, m.params)}</span> })}</dd></div>
        )}
        <div><dt>{tr('schedule.d.prompt')}</dt><dd className="sch-prompt">{task.prompt}</dd></div>
        <div><dt>{tr('schedule.d.cli')}</dt><dd>{cliName}</dd></div>
        <div><dt>{tr('schedule.d.tz')}</dt><dd>{task.tz}</dd></div>
        <div><dt>{tr('schedule.d.perm')}</dt><dd>{tr(task.perm === 'observe' ? 'schedule.perm.observeTip' : 'schedule.perm.taskdirTip')}</dd></div>
        <div><dt>{tr('schedule.d.network')}</dt><dd>{tr(task.network ? 'schedule.d.networkOn' : 'schedule.d.networkOff')}</dd></div>
        <div><dt>{tr('schedule.d.catchUp')}</dt><dd>{tr(task.catchUp === 'skip' ? 'schedule.d.catchUp.skip' : 'schedule.d.catchUp.latest12h')}</dd></div>
        <div><dt>{tr('schedule.d.limits')}</dt><dd>{tr('schedule.d.limitsValue', { m: task.limits.maxMinutes, n: task.limits.maxRunsPerDay, k: task.limits.failStop })}</dd></div>
        <div>
          <dt>{tr('schedule.d.notify')}<HelpTip text={tr('schedule.d.notifyHelp')} label={tr('schedule.d.notify')} /></dt>
          {/* 提醒档（失败时 / 每次 / 每天汇总 / 不提醒）：用户在这里直接选，不经 AI；主进程改完推回新视图 */}
          <dd><select className="ui-input sch-select" data-testid="sch-notify-select" aria-label={tr('schedule.d.notify')} value={task.notify} onChange={(e) => { void window.api.schedule.setNotify(task.id, e.target.value) }}>
            {(['failure', 'always', 'daily', 'never'] as const).map((m) => <option key={m} value={m}>{tr(`schedule.d.notify.${m}` as 'schedule.d.notify.failure')}</option>)}
          </select></dd>
        </div>
        <div>
          <dt>{tr('schedule.d.brief')}<HelpTip text={tr('schedule.d.briefHelp')} label={tr('schedule.d.brief')} /></dt>
          <dd><button type="button" role="switch" aria-checked={task.brief} data-testid="sch-brief-switch" className={`sch-switch${task.brief ? ' on' : ''}`} disabled={briefBusy} onClick={toggleBrief}><i /></button></dd>
        </div>
      </dl>
      {task.state === 'draft' && <p className="sch-draft-hint">{tr('schedule.card.hintDraft')}</p>}
    </>
  )
}

/** 一个任务的全部动作。启用 / 暂停 / 试跑 / 删除都只是一次 IPC；删除要点两次（第一次变成「再点一次确认」） */
export function useTaskActions(task: TaskView): {
  busy: boolean; note: string | null; confirmDelete: boolean
  toggle(): void; runNow(): void; remove(): void; folder(): void
} {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  useEffect(() => { if (!confirmDelete) return; const t = window.setTimeout(() => setConfirmDelete(false), 3500); return () => window.clearTimeout(t) }, [confirmDelete])
  useEffect(() => { if (!note) return; const t = window.setTimeout(() => setNote(null), 4000); return () => window.clearTimeout(t) }, [note])
  const run = async (fn: () => Promise<{ ok: boolean; error?: string }>): Promise<void> => {
    setBusy(true)
    try { const r = await fn(); if (!r.ok && r.error) setNote(r.error) } finally { setBusy(false) }
  }
  return {
    busy, note, confirmDelete,
    toggle: () => { void run(() => (task.state === 'active' ? window.api.schedule.pause(task.id) : window.api.schedule.enable(task.id))) },
    runNow: () => { void run(() => window.api.schedule.runNow(task.id)) },
    remove: () => { if (!confirmDelete) { setConfirmDelete(true); return } setConfirmDelete(false); void run(() => window.api.schedule.delete(task.id)) },
    folder: () => { void window.api.schedule.openFolder(task.id) }
  }
}

/** 运行记录：展开时从任务文件夹读每次运行的 run.json；点「查看结果」读 result.md 摊在下面 */
export function RunHistory({ task }: { task: TaskView }): JSX.Element {
  const tr = useT()
  const lang = useLang()
  const now = useNow()
  const [runs, setRuns] = useState<RunSummary[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [text, setText] = useState<string | null>(null)
  // 任务有新一次结果（last 变了）就重读
  const stamp = `${task.last?.at ?? 0}:${task.running}`
  useEffect(() => { let on = true; void window.api.schedule.runs(task.id).then((r) => { if (on) setRuns(r) }).catch(() => { if (on) setRuns([]) }); return () => { on = false } }, [task.id, stamp])
  // 这次运行有助手文件夹里的汇报副本时，「查看结果」直接在助手的预览里打开那一份（渲染好的 Markdown，同「汇报」页）并标已读；
  // 没有副本（功能上线前的运行 / 超出保留期 / 看板甘特视图里没有助手面板）就回退成原来的内联文本
  const reports = useScheduleReports().reports
  const hasAssistant = useStore((s) => s.viewMode === 'canvas' || s.viewMode === 'split')
  const copyOf = (startedAt: number): ReturnType<typeof reportOfRun> => (hasAssistant ? reportOfRun(reports, task.id, startedAt) : null)
  const view = (r: RunSummary): void => {
    const rep = copyOf(r.startedAt)
    if (rep?.resultPath) { markReportsRead([rep.id]); requestAssistantFile(rep.resultPath); return }
    if (open === r.dir) { setOpen(null); setText(null); return }
    setOpen(r.dir); setText(null)
    void window.api.schedule.result(task.id, r.dir).then((t) => setText(t ?? '')).catch(() => setText(''))
  }
  const shown = useMemo(() => runs ?? [], [runs])
  return (
    <div className="sch-runs">
      <div className="sch-runs-title">{tr('schedule.runs.title')}</div>
      {runs && shown.length === 0 && <div className="sch-empty-sm">{tr('schedule.runs.empty')}</div>}
      {shown.map((r) => {
        const w = whenMsg(r.startedAt, now, task.tz, lang)
        const st = (['ok', 'fail', 'timeout', 'interrupted', 'running', 'not-started'] as const).includes(r.status as 'ok') ? r.status : 'running'
        const dur = r.durationMs !== undefined ? durationMsg(r.durationMs) : null
        const tokens = r.usage ? r.usage.inputTokens + r.usage.outputTokens : 0
        return (
          <div key={r.dir} className="sch-run">
            <div className="sch-run-head">
              <span className="sch-run-when">{tr(w.key, w.params)}</span>
              <span className={`sch-run-status is-${st}`}>{tr(`schedule.runs.status.${st}` as 'schedule.runs.status.ok')}</span>
              {r.trigger && <span className="sch-run-meta">{tr(`schedule.runs.trigger.${r.trigger}` as 'schedule.runs.trigger.manual')}</span>}
              {dur && <span className="sch-run-meta">{tr(dur.key, dur.params)}</span>}
              {tokens > 0 && <span className="sch-run-meta">{tr('schedule.runs.tokens', { n: tokens })}</span>}
              <button type="button" className="chat-card-btn is-ghost is-sm sch-run-view" disabled={!r.hasResult} data-via-assistant={copyOf(r.startedAt) ? '1' : undefined} onClick={() => view(r)}>
                {r.hasResult ? tr(open === r.dir && !copyOf(r.startedAt) ? 'schedule.runs.hide' : 'schedule.runs.view') : tr('schedule.runs.noResult')}
              </button>
            </div>
            {open === r.dir && <pre className="sch-run-text">{text === null ? '…' : text}</pre>}
          </div>
        )
      })}
    </div>
  )
}
