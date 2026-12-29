import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { popupPosition, composerFrameOf } from './composerCandidates'
import { referenceLabel, type ComposerReference } from './composerReferences'
import { useT } from '../../i18n.ts'
import { PopExit } from '../../ui/PopExit'
import { designCoverInPrompt, designCoverOf, designTitleIn } from '../dict/designCover.ts'

/** 设计参考的预览图（随包封面，不联网）。选型台注册的芯片按 id 认；粘贴改过名的、已发送气泡里的芯片 id 里没有套件，
 *  按提示词反查（带目录数据的那份按需加载）。认不出 / 图读不到就没有图，卡片照旧只有文字 */
function useDesignCover(r: ComposerReference): { src: string | undefined; onError: () => void } {
  const [bad, setBad] = useState<{ reference: ComposerReference; srcs: string[] } | null>(null)
  const [found, setFound] = useState<{ reference: ComposerReference; src: string | undefined } | null>(null)
  const failed = bad?.reference === r ? bad.srcs : []
  const usable = (src: string | undefined): string | undefined => (src && !failed.includes(src) ? src : undefined)
  const direct = r.kind === 'dict' ? usable(designCoverOf(r.id)) ?? usable(designCoverInPrompt(r.payload)) : undefined
  const title = r.kind === 'dict' && !direct ? designTitleIn(r.payload) : undefined
  useEffect(() => {
    if (!title) return
    let alive = true
    void import('../dict/designCoverLookup.ts').then(m => { if (alive) setFound({ reference: r, src: m.designCoverByTitle(title) }) }).catch(() => {})
    return () => { alive = false }
  }, [title, r])
  const src = direct ?? (found?.reference === r ? usable(found.src) : undefined)
  return { src, onError: () => { if (src) setBad({ reference: r, srcs: [...failed, src] }) } }
}

function Preview({ reference: r, anchor, keepOpen, close }: { reference: ComposerReference; anchor: HTMLElement; keepOpen: () => void; close: () => void }): JSX.Element | null {
  const t = useT()
  const [position, setPosition] = useState<ReturnType<typeof popupPosition>>(null)
  const [image, setImage] = useState(r.imageUrl)
  const [error, setError] = useState('')
  const cover = useDesignCover(r)
  useEffect(() => {
    let alive = true
    setImage(r.imageUrl); setError('')
    if (r.imagePath) void window.api.fs.readImageFile(r.imagePath).then(result => {
      if (!alive) return
      if (result.ok) setImage(result.dataUrl)
      else setError(result.error || t('chat.ref.imageNoPreview'))
    }).catch(() => { if (alive) setError(t('chat.ref.imageNoPreview')) })
    return () => { alive = false }
  }, [r.imagePath, r.imageUrl])
  useLayoutEffect(() => {
    let frame = 0, last = ''
    const update = (): void => {
      const next = anchor.isConnected ? popupPosition(composerFrameOf(anchor).getBoundingClientRect(), innerWidth, innerHeight) : null
      const key = JSON.stringify(next)
      if (key !== last) { last = key; setPosition(next) }
      frame = requestAnimationFrame(update)
    }
    update(); return () => cancelAnimationFrame(frame)
  }, [anchor])
  if (!position) return null
  const head = <>
    <header><span>{referenceLabel(r.kind)}</span><strong>{r.label}</strong></header>
    {r.detail && <p>{r.detail}</p>}
  </>
  return createPortal(<PopExit><div className="ac-reference-preview" data-kind={r.kind} style={position} role="tooltip" onMouseEnter={keepOpen} onMouseLeave={close}>
    {cover.src ? <div className="ac-reference-lead"><img src={cover.src} alt={t('dictUi.ds.coverAlt', { title: r.label })} onError={cover.onError} /><div>{head}</div></div> : head}
    {(r.kind === 'plugin' || r.kind === 'app') && <p className="ac-reference-note">{t('chat.ref.boundNote')}</p>}
    {r.kind === 'image' && (image ? <img src={image} alt={r.label} /> : <p>{error || t('chat.ref.readingImage')}</p>)}
    {image && error && <p>{error}</p>}
    <small>{r.kind === 'dict' ? t('chat.ref.expandsTo') : t('chat.ref.sentContent')}</small><pre>{r.payload}</pre>
  </div></PopExit>, document.body)
}
export function useReferenceHover() {
  const [hover, setHover] = useState<{ reference: ComposerReference; anchor: HTMLElement } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const keepOpen = (): void => clearTimeout(timer.current)
  const close = (): void => { keepOpen(); timer.current = setTimeout(() => setHover(null), 180) }
  const show = (reference: ComposerReference, anchor: HTMLElement): void => { keepOpen(); setHover(current => current?.anchor === anchor && current.reference === reference ? current : { reference, anchor }) }
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (!hover) return
    const escape = (e: KeyboardEvent): void => { if (e.key === 'Escape') setHover(null) }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [!!hover])
  return { show, close, keepOpen, preview: hover && <Preview {...hover} keepOpen={keepOpen} close={close} /> }
}
export function ReferenceHover({ reference, children }: { reference: ComposerReference; children: ReactNode }): JSX.Element {
  const hover = useReferenceHover()
  return <span className="ac-reference-hover" tabIndex={0} onMouseEnter={e => hover.show(reference, e.currentTarget)} onMouseLeave={hover.close} onFocus={e => hover.show(reference, e.currentTarget)} onBlur={hover.close}>{children}{hover.preview}</span>
}
