// 对话里的远程 AI 子任务卡（云执行机器库第二期 Task 8，设计 §6.4）：本机 AI 调了 remote_task_start 之后，回答里出这张卡，跟着账本活着变。
//   运行中：CLI 角标 +「远程 AI 子任务 · 标题」+ 副行「在 <机器> 上 · <CLI>」+ 计时；最后 3 行等宽输出；「完整日志」链接；动作区「停止」。
//   完成：结论、改动文件芯片；动作区左「丢弃」「查看 diff」、右主按钮「把改动拉回本机」。拉回被拒时卡内列出文件，本机一个字节不动。
//   失败 / 已停止：一句人话原因 + 一个有用的按钮。已拉回：「已拉回」+「查看 diff」。
// 规矩（15a）：只用 .ui-card / .ui-btn / .ui-chip 与令牌；动作区单独一条、主按钮只一个；内容里能点的写成链接样子；
// 状态图标换状态走 SwapIcon（图标级过渡），状态文字走 SwapText（只变数字时滚数字）、宽度走 SmoothWidth；
// 各段内容的出现 / 消失走 MotionDisclosure（高度过渡，不硬切）；颜色只给状态图标，底一律中性。
// 拉回、丢弃只在用户点了才做；丢弃要确认（应用自己的确认框 requestConfirm，危险档）。
import { lazy, Suspense, useEffect, useId, useState, type JSX } from 'react'
import { useT } from '../../i18n.ts'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import { Notice } from '../../ui/Notice'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { SwapIcon } from '../../ui/motion/SwapIcon'
import { SwapText } from '../../ui/motion/SwapText.tsx'
import { SmoothWidth } from '../../ui/motion/SmoothWidth.tsx'
import type { CloudErrorCode } from '../../../../shared/cloudExecution.ts'
import type { RemoteTaskFetchResult, RemoteTaskPullRefusal } from '../../../../shared/cloudTasks.ts'
import { readableCliLines } from '../../../../shared/cliEventText.ts'
import type { PendingConfirm } from '../../store/shared'
import { CLI_LABEL } from '../workspace/cloudMachinesModel.ts'
import { MachineOnChip } from './MachineChip'
import { useCloudMachineViews } from './useCloudMachineViews.ts'
import type { RemoteTaskRef } from './remoteTaskOf.ts'
import { remoteTaskCardModel, requestRemoteTaskRead, statusText, useRemoteTask, type RemoteTaskCardModel, type RemoteTaskPhase, type RemoteTaskPrimary } from './useRemoteTasks.ts'
import { onRemoteTaskJump, takePendingRemoteJump } from './remoteTaskJump.ts'
import { revealInList } from './revealInList.ts'
import './remoteTaskCard.css'

const DiffView = lazy(() => import('../editor/DiffView').then((m) => ({ default: m.DiffView })))

/** 完整日志最多留这么多字（留尾巴）；在跑时每隔这么久再读一段 */
const LOG_KEEP = 200_000
const LOG_POLL_MS = 3000
/** 卡上最多摆几个改动文件芯片，其余写「另外 N 个」 */
const FILE_CHIPS = 6

type Confirm = (c: PendingConfirm) => void
type Busy = 'stop' | 'pull' | 'discard' | null
type Refusal = { reason: RemoteTaskPullRefusal; files: string[] }

const openMachineSettings = (): void => { window.dispatchEvent(new CustomEvent('eas:open-settings', { detail: { tab: 'cloud' } })) }

/** 状态图标：只有它带颜色（data-phase 定色，见 remoteTaskCard.css）。几何都在 24 格里、描边 1.8 */
function PhaseGlyph({ phase }: { phase: RemoteTaskPhase }): JSX.Element {
  const path = phase === 'running' ? <path className="ac-rtask-spin" d="M12 3a9 9 0 1 1-9 9" />
    : phase === 'completed' ? <><circle cx="12" cy="12" r="9" /><path d="m8 12.5 3 3 5-6" /></>
    : phase === 'failed' ? <><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6m0-6-6 6" /></>
    : phase === 'cancelled' ? <><circle cx="12" cy="12" r="9" /><rect x="9" y="9" width="6" height="6" rx="1" /></>
    : phase === 'pulled' ? <><path d="M12 4v11" /><path d="m7.5 10.5 4.5 4.5 4.5-4.5" /><path d="M5 19h14" /></>
    : phase === 'discarded' ? <><circle cx="12" cy="12" r="9" /><path d="M8 12h8" /></>
    : <><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16h.01" /></>
  return <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{path}</svg>
}

/** 账本里的这一条子任务 + 卡片。MessageList 照 AssistantFileCard 的做法按工具回执画它。 */
export function RemoteTaskCard({ task: ref, requestConfirm }: { task: RemoteTaskRef; requestConfirm?: Confirm }): JSX.Element {
  const { task, ledger } = useRemoteTask(ref.taskId)
  useRevealOnJump(ref.taskId)
  return <RemoteTaskCardBody model={remoteTaskCardModel(ref, task, ledger)} requestConfirm={requestConfirm} />
}

/** 从「运行中」（侧栏 / 画布项目菜单 / 灵动岛）点过来：把这张卡带进对话列表的视口（Task 9，remoteTaskJump.ts）。
 *  卡已经挂着就听事件；刚被切出来的对话里的卡挂上时取一次待跳。等两帧再量：切视图 / 对准节点 / 对话跟随滚到底都在这之前落定。
 *  只动列表自己的 scrollTop（revealInList），不 scrollIntoView（会把画布外壳一起滚走）。 */
function useRevealOnJump(taskId: string): void {
  useEffect(() => {
    let raf = 0
    const reveal = (): void => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        raf = requestAnimationFrame(() => {
          for (const el of document.querySelectorAll<HTMLElement>(`[data-remote-task="${CSS.escape(taskId)}"]`)) if (el.checkVisibility()) revealInList(el)
        })
      })
    }
    if (takePendingRemoteJump(taskId)) reveal()
    const off = onRemoteTaskJump((t) => { if (t.taskId === taskId && takePendingRemoteJump(taskId)) reveal() })
    return () => { off(); cancelAnimationFrame(raf) }
  }, [taskId])
}

/** 纯按模型画的卡（本地只管：日志 / diff 展开、按钮忙、拉回被拒的文件、出错的一句）。静态渲染与浏览器测试直接用它。 */
export function RemoteTaskCardBody({ model: m0, requestConfirm, now: nowProp }: { model: RemoteTaskCardModel; requestConfirm?: Confirm; now?: number }): JSX.Element {
  const tr = useT()
  const uid = useId()
  const views = useCloudMachineViews()
  const [logOpen, setLogOpen] = useState(false)
  const [diffOpen, setDiffOpen] = useState(false)
  const [busy, setBusy] = useState<Busy>(null)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const [error, setError] = useState<CloudErrorCode | null>(null)
  // 拉回成功后账本记账可能晚到（或记不进去）：这张卡先按已拉回画
  const [pulledHere, setPulledHere] = useState(false)
  const m: RemoteTaskCardModel = pulledHere && m0.phase === 'completed' ? { ...m0, phase: 'pulled', reasonKey: 'cloud.task.pulledNote', primary: 'diff', secondary: ['discard'] } : m0
  const running = m.phase === 'running'
  const [tick, setTick] = useState(() => Date.now())
  useEffect(() => {
    if (!running || m.startedAt === undefined || nowProp !== undefined) return
    const id = window.setInterval(() => setTick(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [running, m.startedAt, nowProp])
  const now = nowProp ?? tick

  const view = views.find((v) => v.id === m.machine)
  const machineName = view?.machine?.name ?? m.machine
  const cliName = m.cli ? CLI_LABEL[m.cli] : ''
  const fullTitle = tr('cloud.task.card.title', { title: m.title })
  const status = statusText(m, now, tr)
  const api = (): Window['api']['cloudTasks'] | undefined => (typeof window === 'undefined' ? undefined : window.api?.cloudTasks)

  const act = async (kind: Exclude<Busy, null>, fn: () => Promise<void>): Promise<void> => {
    if (busy) return
    setBusy(kind); setError(null)
    try { await fn() } catch { setError('configuration') } finally { setBusy(null) }
  }
  const stop = (): void => { void act('stop', async () => { const r = await api()?.cancel(m.taskId); if (r && !r.ok) setError(r.error) }) }
  const pull = (): void => {
    void act('pull', async () => {
      setRefusal(null)
      const r = await api()?.pull(m.taskId)
      if (!r) return
      if (r.ok) { setPulledHere(true); return }
      if ('reason' in r) setRefusal({ reason: r.reason, files: r.files })
      else setError(r.error)
    })
  }
  const discard = (): void => {
    const go = (): void => { void act('discard', async () => { const r = await api()?.discard(m.taskId); if (r && !r.ok) setError(r.error) }) }
    requestConfirm?.({ message: tr('cloud.task.discardConfirm', { branch: m.branch }), confirmLabel: tr('cloud.task.discard'), danger: true, onConfirm: go })
  }
  const toggleLog = (): void => setLogOpen((v) => !v)
  const toggleDiff = (): void => setDiffOpen((v) => !v)

  const primaryLabel = (p: RemoteTaskPrimary): string =>
    p === 'stop' ? tr('cloud.task.stop') : p === 'pull' ? tr('cloud.task.pull') : p === 'diff' ? tr(diffOpen ? 'cloud.task.diffHide' : 'cloud.task.diff')
      : p === 'settings' ? tr('cloud.task.manage') : p === 'limit' ? tr('cloud.task.raiseLimit') : p === 'retry' ? tr('cloud.task.retry') : tr(logOpen ? 'cloud.task.logClose' : 'cloud.task.logOpen')
  const primaryRun = (p: RemoteTaskPrimary): (() => void) =>
    p === 'stop' ? stop : p === 'pull' ? pull : p === 'diff' ? toggleDiff : p === 'settings' || p === 'limit' ? openMachineSettings
      : p === 'retry' ? () => requestRemoteTaskRead() : toggleLog
  const hasActions = !!m.primary || m.secondary.length > 0
  const showDone = m.phase === 'completed' || m.phase === 'pulled'
  const moreFiles = m.files.length - FILE_CHIPS

  return (
    <section className="ui-card ui-card--compact ac-rtask" data-remote-task={m.taskId} data-phase={m.phase} aria-label={fullTitle} aria-busy={busy ? true : undefined}>
      <div className="ac-rtask-main">
        <div className="ac-rtask-head">
          <span className="ac-rtask-cli" aria-hidden="true"><CliBrandIcon cliId={m.cli} size={16} /></span>
          <div className="ac-rtask-heading">
            <div className="ac-rtask-title" data-tip={fullTitle}>{fullTitle}</div>
            <div className="ac-rtask-sub">
              <MachineOnChip name={machineName} view={view} />
              {cliName && <span className="ac-rtask-cliname">· {cliName}</span>}
            </div>
          </div>
          <span className="ui-chip ui-chip--status ac-rtask-status" data-phase={m.phase} role="status">
            <span className="ac-rtask-glyph"><SwapIcon id={m.phase}><PhaseGlyph phase={m.phase} /></SwapIcon></span>
            <SmoothWidth><SwapText text={status} /></SmoothWidth>
          </span>
        </div>

        <MotionDisclosure open={running} id={`${uid}-tail`}>
          <pre className="ac-rtask-tail" aria-label={tr('cloud.task.tailAria')}>{m.tail.length ? m.tail.join('\n') : tr('cloud.task.tailEmpty')}</pre>
        </MotionDisclosure>

        <MotionDisclosure open={showDone} id={`${uid}-done`}>
          <div className="ac-rtask-done">
            <p className="ac-rtask-summary">{m.summary || tr('cloud.task.noSummary')}</p>
            {m.files.length > 0
              ? <div className="ac-rtask-files" role="list" aria-label={m.files.length === 1 ? tr('cloud.task.filesOne') : tr('cloud.task.files', { n: m.files.length })}>
                <span className="ac-rtask-files-n">{m.files.length === 1 ? tr('cloud.task.filesOne') : tr('cloud.task.files', { n: m.files.length })}</span>
                {m.files.slice(0, FILE_CHIPS).map((f) => <span key={f} role="listitem" className="ui-chip ac-rtask-file" data-tip={f}>{f.split('/').pop()}</span>)}
                {moreFiles > 0 && <span role="listitem" className="ui-chip ac-rtask-file" data-tip={m.files.slice(FILE_CHIPS).join('\n')}>{tr('cloud.task.filesMore', { n: moreFiles })}</span>}
              </div>
              : <p className="ac-rtask-note">{tr('cloud.task.noChanges')}</p>}
          </div>
        </MotionDisclosure>

        <MotionDisclosure open={!!m.reasonKey} id={`${uid}-reason`}>
          {m.reasonKey && <p className="ac-rtask-note">{tr(m.reasonKey, { cli: cliName || tr('cloud.task.card.kind') })}</p>}
        </MotionDisclosure>

        <MotionDisclosure open={!!refusal} id={`${uid}-refused`}>
          {refusal && <Notice tone={refusal.reason === 'restore-failed' ? 'error' : 'warn'} className="ac-rtask-refused" data-pull-refused={refusal.reason}>
            <span>{tr(`cloud.task.pullRefused.${refusal.reason}`)}</span>
            <ul className="ac-rtask-refused-files">{refusal.files.map((f) => <li key={f}>{f}</li>)}</ul>
          </Notice>}
        </MotionDisclosure>

        <MotionDisclosure open={!!error} id={`${uid}-error`}>
          {error && <Notice tone="error" className="ac-rtask-error">{tr(`cloud.error.${error}`)}</Notice>}
        </MotionDisclosure>

        {/* 运行中 → 失败 / 已停止时这个链接会走（日志改由主按钮给），出现 / 消失同样走高度过渡，不硬切 */}
        <MotionDisclosure open={m.logLink} id={`${uid}-loglink`}>
          <button type="button" className="ac-rtask-link" aria-expanded={logOpen} aria-controls={logOpen ? `${uid}-log` : undefined} onClick={toggleLog} data-rtask-log="">
            {tr(logOpen ? 'cloud.task.logClose' : 'cloud.task.logOpen')}
          </button>
        </MotionDisclosure>
        <MotionDisclosure open={logOpen} id={`${uid}-log`}>
          {() => <TaskLog taskId={m.taskId} />}
        </MotionDisclosure>
        <MotionDisclosure open={diffOpen} id={`${uid}-diff`}>
          {() => <TaskDiff taskId={m.taskId} />}
        </MotionDisclosure>
      </div>

      <MotionDisclosure open={hasActions} id={`${uid}-actions`} className="ac-rtask-actions-wrap">
        <div className="ac-rtask-actions">
          {m.secondary.map((s) => s === 'discard'
            ? <button key={s} type="button" className="ui-btn ui-btn--ghost ui-btn--sm" data-rtask-action="discard" disabled={!!busy || !requestConfirm} aria-busy={busy === 'discard' || undefined} onClick={discard}>{tr('cloud.task.discard')}</button>
            : <button key={s} type="button" className="ui-btn ui-btn--secondary ui-btn--sm" data-rtask-action="diff" aria-expanded={diffOpen} disabled={!!busy} onClick={toggleDiff}>{tr(diffOpen ? 'cloud.task.diffHide' : 'cloud.task.diff')}</button>)}
          <span className="ac-rtask-grow" />
          {m.primary && (
            <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" data-rtask-action={m.primary} disabled={!!busy && busy !== m.primary}
              aria-busy={busy === m.primary || undefined} onClick={primaryRun(m.primary)}>{primaryLabel(m.primary)}</button>
          )}
        </div>
      </MotionDisclosure>
    </section>
  )
}

/** 完整日志：从头读，跑着就每隔几秒接着读；只留尾巴 LOG_KEEP 字 */
function TaskLog({ taskId }: { taskId: string }): JSX.Element {
  const tr = useT()
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState<CloudErrorCode | null>(null)
  useEffect(() => {
    let stopped = false, timer = 0, offset = 0
    const read = async (): Promise<void> => {
      const r = await window.api?.cloudTasks?.log(taskId, offset).catch(() => null)
      if (stopped) return
      if (!r) { setError('configuration'); return }
      if (!r.ok) { setError(r.error); return }
      offset = r.next
      setText((prev) => ((prev ?? '') + r.text).slice(-LOG_KEEP))
      if (!r.done) timer = window.setTimeout(() => void read(), r.text ? 0 : LOG_POLL_MS)
    }
    void read()
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [taskId])
  if (error) return <Notice tone="error" className="ac-rtask-error">{tr(`cloud.error.${error}`)}</Notice>
  // 日志是 CLI 原始输出（每行一个 JSON 事件）：显示前翻成人话；读到一半的最后一行是 JSON 碎片，等读全了再出来
  const readable = text === null ? null : readableCliLines(text.split('\n')).join('\n')
  return <pre className="ac-rtask-log" tabIndex={0} aria-label={tr('cloud.task.logOpen')}>{readable === null ? tr('cloud.task.logLoading') : readable || tr('cloud.task.logEmpty')}</pre>
}

/** 查看 diff：先取回到本机的 refs/tavo/…（不动用户分支），文件列表写成链接，点哪个看哪个（复用 editor/DiffView：commit = 末端、base = 基线） */
function TaskDiff({ taskId }: { taskId: string }): JSX.Element {
  const tr = useT()
  const [r, setR] = useState<RemoteTaskFetchResult | null>(null)
  const [file, setFile] = useState<string | null>(null)
  useEffect(() => {
    let stopped = false
    void (window.api?.cloudTasks?.fetch(taskId) ?? Promise.resolve(null)).catch(() => null).then((res) => {
      if (stopped) return
      const out: RemoteTaskFetchResult = res ?? { ok: false, error: 'configuration' }
      setR(out)
      if (out.ok) setFile(out.files[0] ?? null)
    })
    return () => { stopped = true }
  }, [taskId])
  if (!r) return <p className="ac-rtask-note">{tr('cloud.task.diffLoading')}</p>
  if (!r.ok) return <Notice tone="error" className="ac-rtask-error">{tr(`cloud.error.${r.error}`)}</Notice>
  if (!r.files.length) return <p className="ac-rtask-note">{tr('cloud.task.diffNone')}</p>
  return (
    <div className="ac-rtask-diff">
      <div className="ac-rtask-diff-files" role="group" aria-label={tr('cloud.task.diffFilesAria')}>
        {r.files.map((f) => <button key={f} type="button" className="ac-rtask-link" aria-pressed={f === file} data-tip={f} onClick={() => setFile(f)}>{f}</button>)}
      </div>
      {file && <div className="ac-rtask-diff-view">
        <Suspense fallback={<p className="ac-rtask-note">{tr('cloud.task.diffLoading')}</p>}>
          <DiffView key={`${r.tip}:${file}`} cwd={r.project} relPath={file} commit={r.tip} base={r.base} />
        </Suspense>
      </div>}
    </div>
  )
}
