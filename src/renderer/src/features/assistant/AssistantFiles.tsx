// 助理产出的文件（v2 D17A，交互稿 docs/reports/2026-10-22-personal-assistant-v2-prototype.html 第 5 节）：
// 回复里一张文件卡（图标 + 名字 + 类型 · 大小 · 一句说明，悬停看路径），点开是盖住整个窗口的预览弹窗。
//   · Markdown 渲染（renderMarkdown 先转义再拼标签，模型写的 HTML 一律当文本）；CSV 按表格；文本 / JSON 原样。
//   · HTML 放在 assistant-file 分区的 webview 里：主进程挂载时把 src 换成 eas-page://a-files/…，只给助理 files/ 里的文件、封死代理、禁跳转、禁开窗
//     （main/web/localPageSession.ts、main/index.ts），
//     不联网、拿不到应用接口（webview 一律无 preload、沙箱，hardenWebviewPreferences）。
//   · 在文件夹里显示 / 用默认应用打开 走 assistant:fileReveal / fileOpen（主进程按路径收口）；放到画布只在画布视图出现（同 Q3）。
//   · Esc / 点外面 / 关闭键关。焦点在 HTML 预览里时宿主收不到按键：往预览页里注入一行监听，按到 Esc 打一条约定的 console 消息，
//     宿主听 webview 的 console-message 关弹窗（不走主进程：guest 上的 before-input-event 收不到转进来的按键，真机验收 10k 抓到）。
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../../i18n.ts'
import { CloseIcon } from '../../ui/Icons'
import { renderMarkdown } from '../editor/markdown'
import { canvasColor, PROBE_SCRIPT, type SchemeProbe } from '../web/guestCanvas'
import { useOpenInCanvas, viewportCenter } from '../canvas/useOpenInCanvas'
import { formatBytes, parseCsv, type AssistantFile } from './assistantFileOf.ts'
import '../editor/editor.css'
import './assistant.css'
import { PopExit } from '../../ui/PopExit'
import { ASSISTANT_FILE_PARTITION } from '../../../../shared/localPageUrl.ts'

/** 助理预览分区（shared/localPageUrl.ts 定义，主进程同一个）：挂载时换成 eas-page://a-files/…，只给助理 files/ 里的文件、封死代理 */
const PREVIEW_PARTITION = ASSISTANT_FILE_PARTITION
/** 预览页里按了 Esc 时打的那条 console 消息（页面自己打了也只是关掉预览，没有别的作用） */
const ESC_SIGNAL = '__eas_assistant_preview_escape__'
const CSV_PREVIEW_ROWS = 500

/** 回复里的一张文件卡。放到画布（只读节点）后，.html 的「渲染还是源码」选择浮层也挂在这里（卡片一直在，弹窗已关） */
export function AssistantFileCard({ file }: { file: AssistantFile }): JSX.Element {
  const t = useT()
  const [open, setOpen] = useState(false)
  const card = useRef<HTMLButtonElement>(null)
  const { openInCanvas, htmlChoice, canPlace } = useOpenInCanvas({ readOnly: true })
  const desc = [t(`assistant.file.kind.${file.kind}`), formatBytes(file.bytes), file.summary].filter(Boolean).join(' · ')
  return (
    <>
      <button ref={card} type="button" className="ui-card ui-card--compact ui-card--interactive asst-file" data-tip={file.path} data-file-kind={file.kind} onClick={() => setOpen(true)}>
        <span className="asst-file-icon" data-kind={file.kind} aria-hidden="true">{file.kind.toUpperCase()}</span>
        <span className="asst-file-meta">
          <span className="asst-file-name">{file.name}</span>
          <span className="asst-file-desc">{desc}</span>
        </span>
        <span className="asst-file-open">{t('assistant.file.open')}</span>
      </button>
      {open && (
        <AssistantFilePreview
          file={file}
          canPlace={canPlace}
          onPlace={() => { const c = viewportCenter(); setOpen(false); openInCanvas(file.path, c.wx, c.wy) }}
          onClose={() => { setOpen(false); card.current?.focus() }}
        />
      )}
      {htmlChoice}
    </>
  )
}

type Loaded = { state: 'loading' } | { state: 'ok'; text: string; url: string; bytes: number } | { state: 'error'; code: 'not-found' | 'too-large' }

export function AssistantFilePreview({ file, canPlace, onPlace, onClose }: { file: AssistantFile; canPlace: boolean; onPlace: () => void; onClose: () => void }): JSX.Element {
  const t = useT()
  const dialog = useRef<HTMLDivElement>(null)
  const [data, setData] = useState<Loaded>({ state: 'loading' })
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    let live = true
    void window.api.assistant.fileRead(file.path).then(
      (r) => { if (live) setData(r.ok ? { state: 'ok', text: r.text, url: r.url, bytes: r.bytes } : { state: 'error', code: r.code }) },
      () => { if (live) setData({ state: 'error', code: 'not-found' }) }
    )
    return () => { live = false }
  }, [file.path])

  // Esc 关（捕获阶段先拿到，别让它再去关别的层）；焦点在 HTML 预览里时由 HtmlFrame 的 console 信号关
  useEffect(() => {
    dialog.current?.focus()
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.current() } }
    document.addEventListener('keydown', key, true)
    return () => document.removeEventListener('keydown', key, true)
  }, [])

  const api = window.api.assistant
  return createPortal(
    // data-rp-portal：挂在 body 上的弹层，点它不算「点助理面板外面」（ui/rightPanelRegion.ts）。
    // 点遮罩关要挂在 mousedown 上，不能是 pointerdown：pointerdown 时就把遮罩拿掉的话，紧跟着的 mousedown 落到底下的画布上，
    // 助理面板「点外面收起」会把整个面板也关掉（真机验收 10g 抓到）。mousedown 时面板那道捕获监听先跑、看到的还是遮罩
    <PopExit><div className="asst-fv-wrap" data-rp-portal="" onMouseDown={(e) => { if (e.target === e.currentTarget) close.current() }}>
      <div ref={dialog} className="asst-fv" role="dialog" aria-modal="true" aria-label={t('assistant.file.aria', { name: file.name })} tabIndex={-1}>
        <div className="asst-fv-head">
          <div className="asst-fv-title">
            <div className="asst-fv-name">{file.name}</div>
            <div className="asst-fv-sub">{/* 按路径打开的（汇报页 / 画布）事先不知道大小，读到文件后用主进程报的字节数 */}
            {[t(`assistant.file.kind.${file.kind}`), formatBytes(data.state === 'ok' ? data.bytes : file.bytes), file.summary].filter(Boolean).join(' · ')}</div>
          </div>
          <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => { void api.fileReveal(file.path) }}>{t('assistant.file.reveal')}</button>
          <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => { void api.fileOpen(file.path) }}>{t('assistant.file.openWith')}</button>
          {canPlace && <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" data-testid="asst-fv-place" onClick={onPlace}>{t('assistant.file.toCanvas')}</button>}
          <button type="button" className="ui-btn ui-btn--icon ui-btn--ghost ui-btn--sm" aria-label={t('assistant.file.close')} onClick={() => close.current()}><CloseIcon size={16} /></button>
        </div>
        <div className={`asst-fv-body${file.kind === 'html' && data.state === 'ok' ? ' is-frame' : ''}`}>
          {data.state === 'loading' && <div className="asst-fv-note">{t('assistant.file.loading')}</div>}
          {data.state === 'error' && <div className="asst-fv-note" role="alert">{t(data.code === 'too-large' ? 'assistant.file.tooLarge' : 'assistant.file.gone')}</div>}
          {data.state === 'ok' && <FileBody kind={file.kind} text={data.text} url={data.url} onEscape={() => close.current()} />}
        </div>
        <div className="asst-fv-foot">
          {file.kind === 'html' && <span className="asst-fv-safe">{t('assistant.file.htmlNote')}</span>}
          <span className="asst-fv-path" title={file.path}>{file.path}</span>
        </div>
      </div>
    </div></PopExit>,
    document.body
  )
}

function FileBody({ kind, text, url, onEscape }: { kind: AssistantFile['kind']; text: string; url: string; onEscape: () => void }): JSX.Element {
  const t = useT()
  if (kind === 'md') return <div className="asst-fv-md md-view" dangerouslySetInnerHTML={{ __html: renderMarkdown(text, '') }} />
  if (kind === 'html') return <HtmlFrame url={url} onEscape={onEscape} />
  if (kind === 'csv') {
    const rows = parseCsv(text, CSV_PREVIEW_ROWS + 1)
    const [head, ...body] = rows
    return (
      <div className="asst-fv-table">
        <table>
          {head && <thead><tr>{head.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>}
          <tbody>{body.slice(0, CSV_PREVIEW_ROWS).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
        </table>
        {body.length > CSV_PREVIEW_ROWS && <div className="asst-fv-note">{t('assistant.file.csvMore', { n: CSV_PREVIEW_ROWS })}</div>}
      </div>
    )
  }
  let shown = text
  if (kind === 'json') { try { shown = JSON.stringify(JSON.parse(text), null, 2) } catch { /* 坏 JSON 原样给人看 */ } }
  return <pre className="asst-fv-pre">{shown}</pre>
}

/** HTML 预览：assistant-file 分区的 webview（同汇报预览，用 createElement 建、卸载即销毁）。没声明配色的页白底，声明深色的深底 */
function HtmlFrame({ url, onEscape }: { url: string; onEscape: () => void }): JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const escape = useRef(onEscape)
  escape.current = onEscape
  useEffect(() => {
    const parent = host.current
    if (!parent) return
    const guest = document.createElement('webview') as Electron.WebviewTag
    guest.className = 'asst-fv-web'
    guest.setAttribute('partition', PREVIEW_PARTITION)
    guest.addEventListener('dom-ready', () => {
      void guest.executeJavaScript(PROBE_SCRIPT).then((p) => { if (guest.isConnected) guest.style.background = canvasColor(p as SchemeProbe) }, () => {})
      void guest.executeJavaScript(`document.addEventListener('keydown',function(e){if(e.key==='Escape')console.log(${JSON.stringify(ESC_SIGNAL)})},true)`).catch(() => {})
    })
    guest.addEventListener('console-message', (e) => { if ((e as Event & { message?: string }).message === ESC_SIGNAL) escape.current() })
    guest.setAttribute('src', url)
    parent.appendChild(guest)
    return () => { guest.remove() }
  }, [url])
  return <div ref={host} className="asst-fv-webhost" />
}
