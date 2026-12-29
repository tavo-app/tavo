// 整个会话的「文件」入口（文件名带 Button：macOS 大小写不敏感，不能和 turnOutputs.ts 只差大小写）。
// 消息列表外、输入框上方只摆一个入口；先开文件目录，再点文件用模态弹窗预览。
// 行尾保留在文件夹中显示（用户亲手点的那颗）；点文件一律开预览框（预览不了的在框里给「预览不了」块 + 两颗按钮，不自动拉起访达）。
import { ConversationShelfContext } from './conversationShelfFeed'
import { useContext } from 'react'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { resolveSpaceId, spaceOfFrame } from '../../../../shared/spaces.ts'
import type { TurnOutput } from '../../../../shared/turnOutput.ts'
import { useT } from '../../i18n.ts'
import { useStore } from '../../store'
import { projectIdOfFrame } from '../../store/canvasSlice'
import { OutputPreviewDialog } from './OutputPreviewDialog'
import { FilesIcon, CodeIcon, MoreIcon, ChevronDownIcon, FolderOpenIcon, CloseIcon } from '../../ui/Icons'
import { KIND_ICON } from './outputKindIcon.ts'
import { displayPath, groupOutputsByKind, type CodeFile, type RunFiles } from './turnOutputs.ts'
import './turnOutputs.css'
import { AssetTransferPanel } from './AssetTransferPanel'
import { PopExit } from '../../ui/PopExit'
import { useSubscription } from '../../ui/effects'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { DiffBlock, DiffStat } from './DiffBlock'

const thumbCache = new Map<string, string>()

function Thumb({ o }: { o: TurnOutput }): JSX.Element {
  const [url, setUrl] = useState<string | undefined>(() => thumbCache.get(o.path))
  useEffect(() => {
    if (o.kind !== 'image' || url) return
    let alive = true
    void window.api.fs.readImageFile(o.path).then((r) => { if (r.ok && r.dataUrl) { thumbCache.set(o.path, r.dataUrl); if (alive) setUrl(r.dataUrl) } }).catch(() => undefined)
    return () => { alive = false }
  }, [o.path, o.kind, url])
  const Icon = KIND_ICON[o.kind]
  return <span className="ac-out-thumb" data-kind={o.kind}>{url ? <img src={url} alt="" draggable={false} /> : <Icon size={16} />}</span>
}

export function TurnOutputs({ outputs, leafId, historyKey }: { outputs?: TurnOutput[]; leafId?: string; historyKey?: string }): JSX.Element | null {
  const tr = useT()
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState<TurnOutput | null>(null)
  const [note, setNote] = useState('')
  const root = useRef<HTMLSpanElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  // 弹窗朝哪边开、最高多少：图标靠近窗口顶部时向上开会被标题栏盖住（实测），所以按上下剩余空间选方向并限高
  const [place, setPlace] = useState({ below: false, maxH: 360, left: 8, edge: 8 })
  const [organizing, setOrganizing] = useState(false)
  const scope = useStore((s) => {
    if (!historyKey || !leafId || s.viewMode !== 'canvas') return ''
    for (const f of s.canvas.frames) {
      const node = f.nodes.find(n => n.leafId === leafId)
      if (!node || (node.chatId ?? node.id) !== historyKey) continue
      const projectId = projectIdOfFrame(s.canvas.frames, f.id)
      if (projectId && !f.collapsed && (!s.maximizedNode || s.maximizedNode.nodeId === node.id) && spaceOfFrame(f.id, s.canvas.frames, s.projects, s.spaces) === resolveSpaceId(s.canvas.activeSpaceId, s.spaces)) return JSON.stringify([projectId, f.id, node.id])
    }
    return ''
  })
  const ctx = useMemo(() => {
    if (!scope || !leafId || !historyKey) return null
    const [projectId, frameId, moduleId] = JSON.parse(scope) as string[]
    return { projectId, frameId, moduleId, leafId, historyKey }
  }, [scope, leafId, historyKey])
  useLayoutEffect(() => {
    if (!open || !root.current) return
    const measure = (): void => {
      const el = root.current
      if (!el) return
      const r = el.getBoundingClientRect(), label = (el.querySelector('button') ?? el).getBoundingClientRect()
      const above = r.top - 56 - 8, below = window.innerHeight - r.bottom - 16
      const wantBelow = above < 240 && below > above
      const maxH = Math.max(140, Math.min(360, wantBelow ? below : above))
      const edge = Math.max(8, Math.min(window.innerHeight - maxH - 8, wantBelow ? r.bottom + 8 : window.innerHeight - r.top + 8))
      const left = Math.max(8, Math.min(label.left, window.innerWidth - Math.min(420, window.innerWidth * .78) - 8))
      setPlace({ below: wantBelow, maxH, left, edge })
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [open])
  useEffect(() => {
    if (!open && !preview) return // 目录没开也没有预览时不挂 Esc 监听：它在捕获阶段 stopImmediatePropagation，常驻会吞掉整个窗口的 Esc（@ 弹层按 Esc 关不掉）
    const onDown = (e: MouseEvent): void => { if (!preview && open && !root.current?.contains(e.target as Node) && !popup.current?.contains(e.target as Node)) setOpen(false) }
    // 模态预览优先于目录：预览开着时 Esc 只关预览，点外面交给预览自己处理，目录不跟着关。
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape' && !document.body.classList.contains('asset-shelf-carrying')) { e.stopImmediatePropagation(); e.preventDefault(); if (preview) setPreview(null); else setOpen(false) } }
    document.addEventListener('mousedown', onDown); window.addEventListener('keydown', onKey, true)
    return () => { document.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey, true) }
  }, [open, preview])
  const inShelf = useContext(ConversationShelfContext)
  if (inShelf || (!outputs?.length && !ctx)) return null
  const list = [...(outputs ?? [])].reverse()
  const transfer = !!ctx && (organizing || !list.length)
  // 一律开预览框：看法由框里的 FilePreview 按 previewOf 定（PDF / 3D / 预览不了的都在框里说清楚，不自动拉起访达）
  const openPreview = (o: TurnOutput): void => {
    setNote('')
    setPreview(o)
  }
  const label = list.length ? tr('chat.out.btn', { n: list.length }) : tr('chat.assetShelf.boxes')
  return (
    <span ref={root} className={`ac-outputs${open ? ' open' : ''}`}>
      <button type="button" className="ac-outputs-btn" aria-label={label} aria-expanded={open} aria-haspopup="dialog" data-tip={open ? undefined : label} onClick={() => { setOpen((v) => !v); setNote('') }}>
        <FilesIcon size={14} /><span className="ac-outputs-label">{list.length ? tr('chat.out.title') : tr('chat.assetShelf.boxes')}</span>{!!list.length && <span className="ac-outputs-n">{list.length}</span>}
      </button>
      {open && createPortal(
        <PopExit><div ref={popup} className={`ac-outputs-pop${transfer ? ' asset-mode' : ''}${place.below ? ' below' : ''}`} role="dialog" data-esc-claim="true" aria-label={tr('chat.out.title')} style={{
          position: 'fixed',
          // 按入口左缘对齐，再夹在窗口内（弹窗宽 min(420, 78vw)，离右缘留 8px）
          left: transfer ? place.left : Math.max(8, Math.min((root.current!.querySelector('.ac-outputs-btn') ?? root.current!).getBoundingClientRect().left, window.innerWidth - Math.min(420, window.innerWidth * 0.78) - 8)),
          bottom: place.below ? undefined : transfer ? place.edge : window.innerHeight - root.current!.getBoundingClientRect().top + 8,
          top: place.below ? (transfer ? place.edge : root.current!.getBoundingClientRect().bottom + 8) : undefined,
          maxHeight: place.maxH
        }}>
          <div className="ac-outputs-head"><b>{transfer ? tr('chat.assetShelf.boxes') : tr('chat.out.title')}</b>{ctx && !!list.length && <button type="button" className="asset-shelf-toggle" data-testid="asset-transfer-toggle" onClick={() => setOrganizing(v => !v)}>{transfer ? tr('chat.out.title') : tr('chat.assetShelf.organize')}</button>}<button type="button" className="ac-outputs-x" aria-label={tr('chat.out.close')} onClick={() => setOpen(false)}><CloseIcon size={12} /></button></div>
          {transfer && ctx ? <AssetTransferPanel key={scope + historyKey} ctx={ctx} /> : <ul className="ac-outputs-list">
            {list.map((o) => (
              <li key={o.path} className="ac-out-row">
                <button type="button" className="ac-out-main" onClick={() => openPreview(o)} data-tip={tr('chat.out.locate')}>
                  <span className="ac-out-kind" data-kind={o.kind}>{o.kind}</span>
                  <span className="ac-out-title">{o.title}</span>
                </button>
                <button type="button" className="ac-out-act" data-tip={tr('chat.out.reveal')} aria-label={tr('chat.out.reveal')} onClick={() => void window.api.fs.showInFolder(o.path)}><FolderOpenIcon size={14} /></button>
              </li>
            ))}
          </ul>}
          {note && <p className="ac-outputs-note" role="status">{note}</p>}
        </div></PopExit>,
        document.body
      )}
      {preview && <OutputPreviewDialog output={preview} leafId={leafId} onClose={() => setPreview(null)} />}
    </span>
  )
}

type Tr = ReturnType<typeof useT>
const kindLabel = (tr: Tr, k: TurnOutput['kind']): string => tr(('chat.out.kind.' + k) as 'chat.out.kind.file')
/** 一个文件一颗：点开预览 */
function FileChip({ o, onOpen, item }: { o: TurnOutput; onOpen: (o: TurnOutput) => void; item?: boolean }): JSX.Element {
  const tr = useT()
  const Icon = KIND_ICON[o.kind]
  return (
    <button type="button" role={item ? 'listitem' : undefined} className="ac-run-link" data-kind={o.kind} data-tip={`${kindLabel(tr, o.kind)} · ${o.path}`} onClick={() => onOpen(o)}>
      <Icon size={14} /><span className="ac-run-link-name">{o.title}</span>
    </button>
  )
}

export function TurnFiles({ files, onOpen }: { files: RunFiles; onOpen: (o: TurnOutput) => void }): JSX.Element {
  return (
    <div className="ac-run-files">
      <FileRow outputs={files.made} kind="made" onOpen={onOpen} />
      <FileRow outputs={files.modified} kind="modified" onOpen={onOpen} />
      <FoldedFiles code={files.code} process={files.process} onOpen={onOpen} />
    </div>
  )
}
function onKeyCapture(emit: (e: KeyboardEvent) => void): () => void {
  window.addEventListener('keydown', emit, true)
  return () => window.removeEventListener('keydown', emit, true)
}
/** 一条回答里的预览框：末尾的文件链接和正文里的路径共用 */
export function ReplyPreview({ output, leafId, onClose }: { output: TurnOutput; leafId?: string; onClose: () => void }): JSX.Element {
  // 只在预览开着时挂：捕获阶段会吞掉整窗的 Esc
  useSubscription(onKeyCapture, (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); onClose() } })
  // 认领 Esc：画布在 window 捕获阶段听 Esc 退出最大化，只给带 data-esc-claim 的弹层让路，不然 Esc 关预览的同时对话也退出最大化了
  return <div data-esc-claim="true"><OutputPreviewDialog output={output} leafId={leafId} onClose={onClose} /></div>
}

/** 一行文件。同类型收进一个图标：这一类只有一个文件就直接显示文件名、点开预览；有多个就显示「类型 + 数量」，点开在行下方展开这一类的文件列表。
 *  类型多到放不下（RUN_KINDS_MAX 个）时，其余整类并进「…」图标，点开列出它们的全部文件 */
const RUN_KINDS_MAX = 4
function FileRow({ outputs, kind, onOpen }: { outputs: TurnOutput[]; kind: 'made' | 'modified'; onOpen: (o: TurnOutput) => void }): JSX.Element | null {
  const tr = useT(), listId = useId()
  const [openKey, setOpenKey] = useState<string | null>(null) // 展开的类型 / 'more'
  if (!outputs.length) return null
  const { visible, hidden } = groupOutputsByKind(outputs, RUN_KINDS_MAX)
  const title = kind === 'modified' ? tr('chat.out.runModified') : tr('chat.out.run')
  const expanded = openKey === 'more' ? hidden : visible.find((g) => g.kind === openKey)?.items ?? []
  const toggle = (key: string): void => setOpenKey((cur) => (cur === key ? null : key))
  return (
    <div className="ac-run-outputs" data-testid={kind === 'modified' ? 'run-modified' : 'run-outputs'} role="group" aria-label={title}>
      <span className="ac-run-outputs-label">{title}</span>
      {visible.map((g) => {
        if (g.items.length === 1) return <FileChip key={g.kind} o={g.items[0]} onOpen={onOpen} />
        const Icon = KIND_ICON[g.kind], label = tr('chat.out.groupAria', { kind: kindLabel(tr, g.kind), n: g.items.length })
        return (
          <button key={g.kind} type="button" className={`ac-run-link ac-run-group${openKey === g.kind ? ' open' : ''}`} data-kind={g.kind} aria-expanded={openKey === g.kind} aria-controls={listId}
            aria-label={label} data-tip={label} onClick={() => toggle(g.kind)}>
            <Icon size={14} /><span>{kindLabel(tr, g.kind)}</span><span className="ac-run-count">{g.items.length}</span><ChevronDownIcon size={12} />
          </button>
        )
      })}
      {hidden.length > 0 && (
        <button type="button" className={`ac-run-link ac-run-ellipsis${openKey === 'more' ? ' open' : ''}`} aria-expanded={openKey === 'more'} aria-controls={listId} aria-label={tr('chat.out.moreAria', { n: hidden.length })} data-tip={tr('chat.out.moreAria', { n: hidden.length })} onClick={() => toggle('more')}>
          <MoreIcon size={14} />
        </button>
      )}
      {expanded.length > 0 && <div id={listId} className="ac-run-list" role="list">{expanded.map((o) => <FileChip key={o.path} o={o} item onOpen={onOpen} />)}</div>}
    </div>
  )
}

/** 「代码 N 个文件」点开看改动（红绿 diff，来自编辑回执，不读盘）；「过程文件 · N」= 验收截图、测试数据、AI 的记忆文件，点开能逐个看 */
function FoldedFiles({ code, process, onOpen }: { code: CodeFile[]; process: TurnOutput[]; onOpen: (o: TurnOutput) => void }): JSX.Element | null {
  const tr = useT(), codeId = useId(), processId = useId()
  const [open, setOpen] = useState<'code' | 'process' | null>(null)
  const [path, setPath] = useState<string | null>(null)
  if (!code.length && !process.length) return null
  const toggle = (k: 'code' | 'process'): void => setOpen((cur) => (cur === k ? null : k))
  const shown = code.length === 1 ? code[0] : code.find((c) => c.path === path)
  const fold = (k: 'code' | 'process', label: string, id: string): JSX.Element => (
    <button type="button" className={`ac-run-link ac-run-group${open === k ? ' open' : ''}`} data-testid={'run-' + k} aria-expanded={open === k} aria-controls={id} onClick={() => toggle(k)}>
      {k === 'code' ? <CodeIcon size={14} /> : <FilesIcon size={14} />}<span>{label}</span><ChevronDownIcon size={12} />
    </button>
  )
  return (
    <div className="ac-run-folded">
      <div className="ac-run-outputs">
        {code.length > 0 && fold('code', tr(code.length === 1 ? 'chat.out.codeOne' : 'chat.out.code', { n: code.length }), codeId)}
        {process.length > 0 && fold('process', tr('chat.out.process', { n: process.length }), processId)}
      </div>
      <MotionDisclosure open={open === 'code'} id={codeId}>
        {code.length > 1 && <div className="ac-run-list is-long" role="list">
          {code.map((c) => (
            <button key={c.path} type="button" role="listitem" className={`ac-run-link${c.path === path ? ' open' : ''}`} aria-pressed={c.path === path} data-tip={c.path} onClick={() => setPath((cur) => (cur === c.path ? null : c.path))}>
              <span className="ac-run-link-name">{c.path.split(/[\\/]/).pop()}</span><DiffStat added={c.added} removed={c.removed} />
            </button>
          ))}
        </div>}
        {shown && <div className="ac-run-diffs">{shown.changes.map((c, i) => <DiffBlock key={shown.path + i} change={c} />)}</div>}
      </MotionDisclosure>
      <MotionDisclosure open={open === 'process'} id={processId}>
        <div className="ac-run-list is-long" role="list">{process.map((o) => <FileChip key={o.path} o={o} item onOpen={onOpen} />)}</div>
      </MotionDisclosure>
    </div>
  )
}
