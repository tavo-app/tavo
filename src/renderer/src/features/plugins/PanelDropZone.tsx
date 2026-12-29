// 插件面板的「外部文件拖入」投放区 + 进度 / 结果条（2026-10-12，清单 drop）。只挂在声明了 drop 的本地插件面板上（PluginPanel 判断）。
//
// · 投放区只在「窗口里有文件在拖」时存在（panelDrop.createFileDragTracker），平时不渲染、不挡面板任何交互；
// · 只处理 isTrusted 的 drop；用 preload 的 pathForFile（webUtils.getPathForFile）取真实路径交给主进程，
//   **iframe 永远拿不到真实路径**——它只收到主进程发的 eas/drop（项目内相对路径）；
// · 进度来自主进程的 eas/drop-progress（同一条 plugin:panelNotify 通道，PluginPanel 同时转给 iframe）。
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useT } from '../../i18n.ts'
import { acceptsText, createFileDragTracker, dropSummary, fmtBytes, knownDropCode, type DropResultLike, type FileDragTracker } from './panelDrop.ts'

let tracker: FileDragTracker | null = null
/** 全窗口一个跟踪器；只有声明了 drop 的面板挂载时才挂监听 */
export function fileDragTracker(): FileDragTracker {
  if (!tracker) tracker = createFileDragTracker(window)
  return tracker
}

const BATCH_CODES = ['too-many', 'total-too-large', 'disk-full']

type Progress = { done: number; total: number; bytes: number; totalBytes: number }
type Outcome =
  | { kind: 'done'; ok: number; failed: { name: string; code: string }[]; cancelled: boolean; batch?: boolean }
  | { kind: 'fail'; code: 'no-panel' | 'no-drop' | 'no-project' | 'busy' | 'not-registered' | 'no-paths' }

export function PanelDropZone({ session, title, rules }: { session: string; title: string; rules: { ext: string[]; maxBytes: number }[] }): JSX.Element {
  const tr = useT()
  const fd = fileDragTracker()
  const dragging = useSyncExternalStore(fd.subscribe, fd.active)
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const busyRef = useRef(false)

  useEffect(() => {
    if (!dragging) setOver(false)
  }, [dragging])

  useEffect(() => window.api.plugins.onPanelNotify((p) => {
    if (p.panelSession !== session || p.method !== 'eas/drop-progress') return
    const v = p.params as Partial<Progress> | null
    if (v && typeof v.done === 'number' && typeof v.total === 'number') setProgress({ done: v.done, total: v.total, bytes: Number(v.bytes) || 0, totalBytes: Number(v.totalBytes) || 0 })
  }), [session])

  // 全部成功的提示 4 秒后自己收起；有失败的要用户点「知道了」
  useEffect(() => {
    if (outcome?.kind !== 'done' || outcome.failed.length || outcome.cancelled) return
    const h = setTimeout(() => setOutcome(null), 4000)
    return () => clearTimeout(h)
  }, [outcome])

  const onDrop = async (e: React.DragEvent): Promise<void> => {
    e.preventDefault()
    e.stopPropagation()
    setOver(false)
    if (!e.nativeEvent.isTrusted) return
    if (busyRef.current) { setOutcome({ kind: 'fail', code: 'busy' }); return }
    const paths = [...e.dataTransfer.files].map((f) => window.api.pathForFile(f)).filter((p) => !!p)
    if (!paths.length) { setOutcome({ kind: 'fail', code: 'no-paths' }); return }
    busyRef.current = true
    setBusy(true)
    setProgress(null)
    setOutcome(null)
    try {
      const r = await window.api.plugins.panelDrop(session, paths)
      if (!r.ok) setOutcome({ kind: 'fail', code: r.code })
      else {
        const s = dropSummary(r.results as DropResultLike[])
        // 整批被拒（超数量 / 超总量 / 磁盘不足）：一句话说原因，不逐个列同一条
        const batch = !s.ok && s.failed.length > 1 && s.failed.every((f) => f.code === s.failed[0].code) && BATCH_CODES.includes(s.failed[0].code)
        setOutcome({ kind: 'done', ok: s.ok, failed: batch ? [{ name: '', code: s.failed[0].code }] : s.failed, cancelled: r.cancelled, batch })
      }
    } catch {
      setOutcome({ kind: 'fail', code: 'no-panel' })
    } finally {
      busyRef.current = false
      setBusy(false)
      setProgress(null)
    }
  }
  const accept = (e: React.DragEvent): void => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    if (!over) setOver(true)
  }
  const acc = acceptsText(rules)

  return (
    <>
      {dragging && (
        <div
          className={`plg-drop-zone${over ? ' is-over' : ''}`}
          data-drop-zone="1"
          onDragEnter={accept}
          onDragOver={accept}
          onDragLeave={(e) => { if (e.currentTarget === e.target) setOver(false) }}
          onDrop={(e) => void onDrop(e)}
        >
          {over && (
            <div className="plg-drop-hint">
              <div className="plg-drop-title">{tr('pluginShell.drop.release', { title })}</div>
              <div className="plg-drop-sub">{tr('pluginShell.drop.accepts', { ext: acc.ext, max: acc.max })}</div>
            </div>
          )}
        </div>
      )}
      {busy && (
        <div className="plg-drop-status" data-drop-status="busy" role="status">
          <span>{progress && progress.total > 0
            ? tr('pluginShell.drop.copying', { done: String(Math.min(progress.done + 1, progress.total)), total: String(progress.total), bytes: fmtBytes(progress.bytes), totalBytes: fmtBytes(progress.totalBytes) })
            : tr('pluginShell.drop.starting')}</span>
          <button type="button" className="ui-btn ui-btn--sm" onClick={() => void window.api.plugins.panelDropCancel(session)}>{tr('pluginShell.drop.cancel')}</button>
        </div>
      )}
      {!busy && outcome && (
        <div className={`plg-drop-status${outcome.kind === 'fail' || (outcome.kind === 'done' && outcome.failed.length) ? ' is-warn' : ''}`} data-drop-status="result" role="status">
          <div className="plg-drop-lines">
            <span data-drop-head="1">{outcome.kind === 'fail'
              ? (outcome.code === 'no-paths' ? tr('pluginShell.drop.noPaths') : tr(`pluginShell.drop.fail.${outcome.code}` as const))
              : outcome.cancelled
                ? tr('pluginShell.drop.cancelled', { ok: String(outcome.ok) })
                : outcome.batch
                  ? tr(`pluginShell.drop.err.${knownDropCode(outcome.failed[0].code)}` as const)
                  : outcome.failed.length
                  ? tr('pluginShell.drop.partial', { ok: String(outcome.ok), bad: String(outcome.failed.length) })
                  : tr('pluginShell.drop.done', { n: String(outcome.ok) })}</span>
            {outcome.kind === 'done' && !outcome.batch && outcome.failed.slice(0, 3).map((f, i) => (
              <span key={i} className="plg-drop-fail" data-drop-code={knownDropCode(f.code)}>{f.name} — {tr(`pluginShell.drop.err.${knownDropCode(f.code)}` as const)}</span>
            ))}
            {outcome.kind === 'done' && !outcome.batch && outcome.failed.length > 3 && <span className="plg-drop-fail">{tr('pluginShell.drop.more', { n: String(outcome.failed.length - 3) })}</span>}
          </div>
          <button type="button" className="ui-btn ui-btn--sm" onClick={() => setOutcome(null)}>{tr('pluginShell.drop.dismiss')}</button>
        </div>
      )}
    </>
  )
}
