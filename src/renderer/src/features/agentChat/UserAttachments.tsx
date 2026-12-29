import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AtSignIcon, DictIcon, FileIcon, FolderIcon, ImageIcon, ListIcon } from '../../ui/Icons'
import { useT } from '../../i18n.ts'
import { historyImageSource } from './historyImage'
import { fmtBytes } from '../plugins/panelDrop'
import type { SentFile } from '../../../../shared/attachments.ts'
import { refPreview, type RefItem } from '../../../../shared/refBlock.ts'
import { ATT_VISIBLE, attItemsOf, type AttImage, type AttItem } from './attItems.ts'
import { PopExit } from '../../ui/PopExit'

export { ATT_VISIBLE, attItemsOf }
export type { AttImage, AttItem }

interface ImgMeta { dim?: string; size?: number }

export function UserAttachments({ images, files, refs, onPreview }: {
  images?: readonly AttImage[]
  files?: readonly SentFile[]
  /** 被隐藏的「@ 引用展开段」里的逐条引用：和附件同一排、共用 3 个 +N 的折叠 */
  refs?: readonly RefItem[] | null
  /** 点图片：thumb = 能立刻显示的缩略图（可能为空），path = 原图路径 */
  onPreview: (v: { path: string; thumb: string; alt: string }) => void
}): JSX.Element | null {
  const tr = useT()
  const items = attItemsOf(images, files, refs)
  const [all, setAll] = useState(false)
  const [tip, setTip] = useState<number | null>(null)
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [metas, setMetas] = useState<Record<string, ImgMeta>>({})
  const rowRef = useRef<HTMLDivElement>(null)
  const btnRefs = useRef<(HTMLButtonElement | null)[]>([])
  const popRef = useRef<HTMLDivElement>(null)
  const timer = useRef(0)
  const popId = useId()

  const shown = all || items.length <= ATT_VISIBLE ? items : items.slice(0, ATT_VISIBLE)
  const rest = items.length - shown.length

  const open = useCallback((i: number, delay: number): void => {
    window.clearTimeout(timer.current)
    if (delay) timer.current = window.setTimeout(() => setTip(i), delay)
    else setTip(i)
  }, [])
  const close = useCallback((): void => { window.clearTimeout(timer.current); setTip(null) }, [])
  useEffect(() => () => window.clearTimeout(timer.current), [])

  // 浮层开着时 Esc 只关浮层（捕获阶段拦住，免得同时触发「停下这一轮」之类的 Esc）
  useEffect(() => {
    if (tip === null) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      e.preventDefault()
      setTip(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [tip])

  // 悬停到图片时才去读缩略图 / 原图尺寸（读盘有成本，不是每条消息都读；每张只读一次）
  const tipItem = tip !== null ? shown[tip] : undefined
  const asked = useRef(new Set<string>())
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])
  const tipKey = tipItem?.key
  useEffect(() => {
    const im = tipItem?.kind === 'image' ? tipItem.image : undefined
    if (!im || asked.current.has(im.path)) return
    asked.current.add(im.path)
    void historyImageSource(im, window.api.fs.readImageFile).then((src) => { if (mounted.current) setThumbs((m) => ({ ...m, [im.path]: src })) })
    if (!im.path) return
    void window.api.fs.readImageFile(im.path).then((r) => {
      if (!mounted.current) return
      if (!r?.ok) { setMetas((m) => ({ ...m, [im.path]: {} })); return }
      const probe = new Image()
      probe.onload = () => { if (mounted.current) setMetas((m) => ({ ...m, [im.path]: { size: r.size, dim: `${probe.naturalWidth} × ${probe.naturalHeight}` } })) }
      probe.onerror = () => { if (mounted.current) setMetas((m) => ({ ...m, [im.path]: { size: r.size } })) }
      probe.src = r.dataUrl
    }, () => { if (mounted.current) setMetas((m) => ({ ...m, [im.path]: {} })) })
  }, [tipKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // 摆位：默认开在图标下方；下方放不下翻到气泡上沿之上；两边都不够才夹在视口里——永远不压在气泡上
  useLayoutEffect(() => {
    const pop = popRef.current
    const btn = tip !== null ? btnRefs.current[tip] : null
    if (!pop || !btn) return
    const b = btn.getBoundingClientRect()
    const bubble = rowRef.current?.closest('.ac-turn-user')?.querySelector('.ac-turn-text')?.getBoundingClientRect()
    const w = pop.offsetWidth, h = pop.offsetHeight, gap = 8
    const x = Math.min(Math.max(gap, b.right - w), window.innerWidth - w - gap)
    let y = b.bottom + gap
    if (y + h > window.innerHeight - gap) {
      const up = (bubble ? bubble.top : b.top) - h - gap
      y = up >= gap ? up : Math.max(gap, window.innerHeight - gap - h)
    }
    pop.style.left = `${x}px`
    pop.style.top = `${y}px`
    pop.dataset.ready = ''
  }, [tip, tipItem, thumbs, metas, all])

  if (items.length === 0) return null

  const activate = (it: AttItem): void => {
    close()
    if (it.kind === 'ref') return
    if (it.kind === 'image' && it.image) {
      onPreview({ path: it.image.path, thumb: it.image.url || thumbs[it.image.path] || '', alt: it.name })
    } else if (it.path) {
      void window.api.fs.showInFolder(it.path)
    }
  }

  const meta = tipItem?.kind === 'image' && tipItem.image ? metas[tipItem.image.path] : undefined
  const sizeText = tipItem ? (tipItem.kind === 'image' ? (meta?.size !== undefined ? fmtBytes(meta.size) : '') : tipItem.size !== undefined ? fmtBytes(tipItem.size) : '') : ''

  return (
    <div className="ac-atts" ref={rowRef} role="group" aria-label={tr('chat.ml.attGroup')} onMouseLeave={close}>
      {shown.map((it, i) => (
        <button key={it.key} type="button" className="ac-att" data-kind={it.kind} data-ref-kind={it.refKind} aria-label={it.alias ? `${it.name} ${it.alias}` : it.name}
          aria-describedby={tip === i ? popId : undefined} aria-expanded={tip === i}
          ref={(el) => { btnRefs.current[i] = el }}
          onMouseEnter={() => open(i, 120)} onFocus={() => open(i, 0)} onBlur={close}
          onClick={() => activate(it)}>
          {it.kind === 'ref' ? (it.refKind === 'paste' ? <ListIcon size={14} /> : it.refKind === 'dict' ? <DictIcon size={14} /> : <AtSignIcon size={14} />)
            : it.kind === 'image' ? <ImageIcon size={14} /> : it.kind === 'folder' ? <><FolderIcon size={14} /><span className="ac-att-name">{it.name}</span></> : <FileIcon size={14} />}
        </button>
      ))}
      {rest > 0 && (
        <button type="button" className="ac-att is-more" aria-label={tr('chat.ml.attMoreAria', { n: rest })} onClick={() => { close(); setAll(true) }}>+{rest}</button>
      )}
      {tipItem && createPortal(
        <PopExit>{tipItem.kind === 'ref' ? (
        <div ref={popRef} id={popId} className="ac-att-pop is-ref" role="tooltip" data-kind="ref" data-ref-kind={tipItem.refKind}>
          <div className="ac-att-pop-meta">
            <span className="ac-att-pop-name">{tipItem.name}</span>
            <pre className="ac-att-pop-ref" data-mono={tipItem.refKind !== 'dict' ? '' : undefined}>{refPreview(tipItem.content ?? '')}</pre>
            <span className="ac-att-pop-hint">{tr('chat.ml.refHint')}</span>
          </div>
        </div>
        ) : (
        <div ref={popRef} id={popId} className="ac-att-pop" role="tooltip" data-kind={tipItem.kind}>
          <div className="ac-att-pop-thumb">
            {tipItem.kind === 'image'
              ? (tipItem.image && (tipItem.image.url || thumbs[tipItem.image.path]) ? <img src={tipItem.image.url || thumbs[tipItem.image.path]} alt="" /> : <ImageIcon size={20} />)
              : tipItem.kind === 'folder' ? <FolderIcon size={22} /> : <FileIcon size={22} />}
          </div>
          <div className="ac-att-pop-meta">
            <span className="ac-att-pop-name">{tipItem.alias ? `${tipItem.alias} · ${tipItem.name}` : tipItem.name}</span>
            {tipItem.kind === 'image' && meta?.dim && <span>{tr('chat.ml.attDim')} · {meta.dim}</span>}
            {sizeText && <span>{tr('chat.ml.attSize')} · {sizeText}</span>}
            {tipItem.path && <span className="ac-att-pop-path" title={tipItem.path}><bdi>{tipItem.path}</bdi></span>}
            {(tipItem.kind === 'image' || tipItem.path) && <span className="ac-att-pop-hint">{tipItem.kind === 'image' ? tr('chat.ml.attHintImg') : tr('chat.ml.attHintFile')}</span>}
          </div>
        </div>
        )}</PopExit>,
        document.body
      )}
    </div>
  )
}
