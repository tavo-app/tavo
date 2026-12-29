import { useEffect, useRef, useState } from 'react'
import { cliProgressView, cliRowAction, newer, type CliRowAction, type CliUpdateRow, type CliUpdateSnapshot, type UpdatableCli } from '../../../../shared/cliUpdates'
import { useT } from '../../i18n.ts'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import { CheckIcon, RefreshIcon } from '../../ui/Icons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { SwapIcon } from '../../ui/motion/SwapIcon'
import { SwapText } from '../../ui/motion/SwapText'
import { SemanticIcon } from '../../ui/SemanticIcons'
import { Switch } from '../../ui/Switch'
import { CliUpdateProgress } from './CliUpdateProgress'
import { CLI_UPDATE_NAMES as names } from './cliUpdateView'
import { SettingGroup } from './SettingGroup'

type Tone = 'bad' | 'busy' | 'ok'
interface Status { tone: Tone; text: string }

/** 记住上一次的非空值：收起动画那 0.24 秒里内容还画着，不能一收就变空白 */
function useLast<T>(value: T | null | undefined): T | null {
  const ref = useRef<T | null>(null)
  if (value !== null && value !== undefined) ref.current = value
  return ref.current
}

const ACTION_KEY = {
  cancel: 'settings.cliUpdates.cancel',
  restart: 'settings.cliUpdates.restart',
  retry: 'settings.cliUpdates.retry',
  update: 'settings.cliUpdates.updateNow',
  check: 'settings.cliUpdates.checkNow'
} as const
const ACTION_CLASS: Record<Exclude<CliRowAction, null>, string> = {
  cancel: 'ui-btn ui-btn--ghost ui-btn--sm',
  restart: 'ui-btn ui-btn--primary ui-btn--sm',
  retry: 'ui-btn ui-btn--sm',
  update: 'ui-btn ui-btn--primary ui-btn--sm',
  check: 'ui-btn ui-btn--sm'
}

function CliUpdateRowView({ row, busy, onRun, onRestart }: {
  row: CliUpdateRow
  busy: boolean
  onRun: (run: () => Promise<CliUpdateSnapshot>) => void
  onRestart: () => void
}): JSX.Element {
  const tr = useT()
  const name = names[row.id]
  const working = row.phase === 'checking' || row.phase === 'downloading'
  const updatable = !row.pending && !!row.latest && newer(row.latest, row.current)
  // 有事才说。回退也会写 pending（旧版本）：那不是「新版本已下好」，版本行的芯片已经写了「重启后生效」，不再多一行
  const status: Status | null =
    row.phase === 'failed' ? { tone: 'bad', text: row.error ?? '' }
      : row.phase === 'checking' ? { tone: 'busy', text: tr('settings.cliUpdates.checking') }
        : row.phase === 'downloading' ? { tone: 'busy', text: tr(cliProgressView(row.progress).verifying ? 'settings.cliUpdates.verifying' : 'settings.cliUpdates.downloading') }
          : row.pending ? (newer(row.pending, row.current) ? { tone: 'ok', text: tr('settings.cliUpdates.ready') } : null)
            : row.checkedAt && !row.latest ? { tone: 'ok', text: tr('settings.cliUpdates.upToDate') }
              : null
  const shown = useLast(status)
  const downloading = row.phase === 'downloading'
  const progress = useLast(downloading ? row.progress ?? { received: 0 } : null)
  const act = cliRowAction(row)
  const api = window.api.cliUpdates
  const click = (): void => {
    if (act === 'restart') onRestart()
    else if (act === 'cancel') onRun(() => api.cancel(row.id))
    else if (act === 'check') onRun(() => api.check(row.id))
    else if (act === 'retry' || act === 'update') onRun(() => api.update(row.id))
  }
  return <div className="cset-cli-update" data-cliupd-row={row.id}>
    <div className="cset-row">
      <span className="cset-cli-identity">
        <CliBrandIcon cliId={row.id} size={20} />
        <span className="cset-cli-id">
          <b>{name}</b>
          <span className="cset-cli-version">
            {tr('settings.cliUpdates.current')}{row.current || tr('settings.cliUpdates.noVersion')}
            {updatable && <span className="ui-chip cset-cli-avail" data-cliupd-available={row.latest}>{tr('settings.cliUpdates.available', { version: row.latest ?? '' })}</span>}
            {row.pending && <span className="ui-chip cset-cli-pending">{tr('settings.cliUpdates.pending', { version: row.pending })}</span>}
          </span>
        </span>
      </span>
      {act && <button type="button" className={ACTION_CLASS[act]} data-cliupd-action={act} disabled={busy}
        aria-label={act === 'retry' ? tr('settings.cliUpdates.retryLabel', { name }) : undefined} onClick={click}>{tr(ACTION_KEY[act])}</button>}
    </div>
    {/* 状态行前的小图标：进行中 = 转圈箭头，失败 = 警示，就绪 / 已是最新 = 勾（2026-11-02 设置页图标与文案第一批） */}
    <MotionDisclosure open={!!status} id={`cliupd-status-${row.id}`}>
      {shown && <div className={`cset-sub cset-cli-st ${shown.tone}`} role="status" data-cliupd-status={shown.tone}>
        <span className="cset-cli-st-ic"><SwapIcon id={shown.tone}>
          {shown.tone === 'bad' ? <SemanticIcon kind="warning" size={12} /> : shown.tone === 'busy' ? <RefreshIcon size={12} aria-hidden="true" /> : <CheckIcon size={12} aria-hidden="true" />}
        </SwapIcon></span>
        <SwapText text={shown.text} />
      </div>}
    </MotionDisclosure>
    <MotionDisclosure open={downloading} id={`cliupd-progress-${row.id}`} className="cset-cli-prog">
      <CliUpdateProgress progress={progress ?? undefined} label={tr('settings.cliUpdates.downloading')} />
    </MotionDisclosure>
    {row.previous && <div className="cset-cli-actions">
      <button type="button" className="cset-trybtn ui-btn ui-btn--sm" disabled={busy || !!row.pending} onClick={() => onRun(() => api.rollback(row.id))}>{tr('settings.cliUpdates.rollback', { version: row.previous })}</button>
    </div>}
    <div className="cset-row cset-cli-autorow">
      <span className="cset-cli-autoname">{tr('settings.cliUpdates.auto')}</span>
      <label className="cset-cli-toggle"><Switch aria-label={tr('settings.cliUpdates.autoLabel', { name })} checked={row.enabled} disabled={busy} onChange={e => onRun(() => api.setEnabled(row.id, e.target.checked))} /></label>
    </div>
  </div>
}

export function CliUpdatesPanel(): JSX.Element {
  const tr = useT()
  const [rows, setRows] = useState<CliUpdateSnapshot>([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState<UpdatableCli | null>(null)
  useEffect(() => {
    let alive = true
    const off = window.api.cliUpdates.onChange(s => { if (alive) setRows(s) })
    void window.api.cliUpdates.get().then(s => { if (alive) setRows(s) }).catch(() => { if (alive) setError(tr('settings.cliUpdates.errRead')) })
    return () => { alive = false; off() }
  }, [])
  async function action(id: UpdatableCli, run: () => Promise<CliUpdateSnapshot>): Promise<void> {
    setSaving(id); setError('')
    try { setRows(await run()) } catch { setError(tr('settings.cliUpdates.errSave')) }
    finally { setSaving(null) }
  }
  // 重启走主进程的正常退出流程；验收实例里回 false（不重启），界面不用变
  const restart = (): void => { setError(''); void window.api.cliUpdates.restart().catch(() => setError(tr('settings.cliUpdates.errSave'))) }
  return <SettingGroup title={tr('settings.cliUpdates.title')} help={tr('settings.cliUpdates.intro')}>
    <div className="cset-cli-updates">
    {!rows.length && !error && <p className="cset-sub">{tr('settings.cliUpdates.reading')}</p>}
    {rows.map(row => <CliUpdateRowView key={row.id} row={row} busy={saving !== null} onRun={run => void action(row.id, run)} onRestart={restart} />)}
    <div className="cset-row cset-cli-bundled"><span className="cset-cli-identity"><CliBrandIcon cliId="omp" bundled size={20} /><span className="cset-cli-id"><b>{tr('settings.cliUpdates.harness')}</b></span></span><span className="cset-rowstate">{tr('settings.cliUpdates.bundled')}</span></div>
    {error && <p className="cset-sub" role="alert">{error}</p>}
    </div>
  </SettingGroup>
}
