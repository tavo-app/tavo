import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ZoomableImage, type ZoomLabels } from './ZoomableImage'
import './imagePopup.css'
import { PopExit } from './PopExit'
import type { ImageContinuity } from './imageContinuity'

// alt / closeLabel / zoomLabels 由调用方传入已翻译的文案；下面的中文默认值只给单测用（单测的 vm 里 import 不了 i18n）。
const DEFAULT_ALT = '图片预览' // i18n-allow: 测试用默认值
const DEFAULT_CLOSE = '关闭图片预览' // i18n-allow: 测试用默认值

/**
 * 挂到 body，避开画布节点 transform / overflow 的裁剪。对话里所有「点图放大」都走这里（附件、Markdown 图片、
 * CLI 返回的图片、聊天导航），居中、适应窗口、可缩放拖动（见 ZoomableImage）。
 * src 为空时显示 status（返回图片的原图还在读 / 读失败）。
 * 弹窗里的键盘、按下、滚轮不往 React 祖先冒泡：它挂在画布节点下面，滚轮缩放不能顺带滚动 / 缩放画布。
 */
/** 一组图里切换：total > 1 才显示左右按钮和「2 / 5」，←/→ 键同样切换（到头循环）。文案由调用方传入已翻译的。 */
export interface ImageNav { index: number; total: number; prevLabel: string; nextLabel: string; counter: string; onPrev: () => void; onNext: () => void }
export interface ImageTransition { surface:ImageContinuity|null; identity:string; trigger:HTMLElement|null; keyboard:boolean; failed:boolean }

/** The img's React owner AND portal destination never change. Only the non-React
 * host moves. Events follow the portal's React ancestry, so forward viewer input
 * explicitly instead of accidentally reopening its original thumbnail button. */
export function SharedImageSurface({surface,owner,src,natural,alt,onError}:{surface:ImageContinuity;owner:RefObject<HTMLButtonElement>;src?:string;natural?:[number,number];alt:string;onError:()=>void}):JSX.Element {
  useLayoutEffect(()=>{surface.source(owner.current,src,natural)})
  useLayoutEffect(()=>()=>surface.source(null),[surface])
  const phase=useSyncExternalStore(surface.subscribe,()=>surface.phase)
  const active=():boolean=>surface.phase!=='thumbnail'
  // Unloaded/offscreen thumbnails have NO img, as before. While the modal or
  // return owns the pixels, keep this exact node even if the source scrolls out.
  const visible=!!src||phase==='opening'||phase==='open'||phase==='closing'
  return createPortal(visible?<img ref={surface.bindImage} alt={alt}
    onError={()=>{if(!active())onError()}}
    onClick={e=>{if(active())e.stopPropagation()}}
    onMouseDown={e=>{if(active())e.stopPropagation()}}
    onWheel={e=>{if(active())e.stopPropagation()}}
    onPointerDown={e=>{if(active()){e.stopPropagation();surface.events.down?.(e)}}}
    onPointerMove={e=>{if(active()){e.stopPropagation();surface.events.move?.(e)}}}
    onPointerUp={e=>{if(active()){e.stopPropagation();surface.events.up?.(e)}}}
    onPointerCancel={e=>{if(active()){e.stopPropagation();surface.events.up?.(e)}}}
    onDoubleClick={e=>{if(active()){e.stopPropagation();surface.events.double?.(e)}}}/>:null,surface.host)
}

export function ImagePopup({ src, status, alt = DEFAULT_ALT, closeLabel = DEFAULT_CLOSE, zoomLabels, className, nav, roomTaskPrivate, transition, onImageError, onClose }: { src?: string; status?: string; alt?: string; closeLabel?: string; zoomLabels?: ZoomLabels; className?: string; nav?: ImageNav; roomTaskPrivate?: true; transition?:ImageTransition; onImageError?: () => void; onClose: () => void }): JSX.Element {
  const multi = !!nav && nav.total > 1
  const dialog = useRef<HTMLDialogElement>(null)
  const [closing,setClosing]=useState(false)
  const closeTimer=useRef<ReturnType<typeof setTimeout>>()
  const focusReturned=useRef(false)
  useEffect(() => {
    const previous = transition?.trigger ?? document.activeElement as HTMLElement | null
    const el = dialog.current
    el?.showModal()
    return () => { clearTimeout(closeTimer.current);el?.close(); if (!focusReturned.current&&previous?.isConnected) previous.focus({ preventScroll: true }) }
  }, [])
  const close=(keyboard=false):void=>{
    if(!transition){onClose();return}
    if(closeTimer.current!==undefined)return
    if(dialog.current)transition.surface?.close(dialog.current,keyboard)
    // Native modality and focus end NOW, not at the end of the visual return.
    dialog.current?.close();if(dialog.current)dialog.current.inert=true
    transition.trigger?.isConnected&&transition.trigger.focus({preventScroll:true})
    focusReturned.current=true
    setClosing(true)
    closeTimer.current=setTimeout(onClose,matchMedia('(prefers-reduced-motion: reduce)').matches||!transition.surface||transition.failed?150:100)
  }
  const content=<dialog ref={dialog} data-room-task-private={roomTaskPrivate === true ? '' : undefined}
      data-image-continuity={transition?'':undefined} data-image-keyboard={transition?.keyboard?'':undefined} data-image-closing={closing?'':undefined}
      aria-hidden={closing?true:undefined}
      className={className ? `image-popup ${className}` : 'image-popup'} aria-label={alt || DEFAULT_ALT}
      onCancel={e => { e.preventDefault(); close(true) }}
      onClick={e => { if (e.target === e.currentTarget) close() }}
      onKeyDown={e => {
        e.stopPropagation()
        if (!multi || e.metaKey || e.altKey || e.ctrlKey) return
        if (e.key === 'ArrowLeft') { e.preventDefault(); nav!.onPrev() }
        else if (e.key === 'ArrowRight') { e.preventDefault(); nav!.onNext() }
      }} onMouseDown={e => e.stopPropagation()} onWheel={e => e.stopPropagation()}>
      <button autoFocus className="image-popup-close" aria-label={closeLabel} onClick={e=>close(e.detail===0)}>×</button>
      {src || (transition?.surface&&!transition.failed) ? <ZoomableImage key={transition?.identity} src={src??''} surface={transition?.surface??undefined} alt={alt} labels={zoomLabels} onError={onImageError} onBackdrop={()=>close()} /> : <p className="image-popup-status" role="status">{status}</p>}
      {multi && <>
        <button type="button" className="image-popup-nav prev" aria-label={nav!.prevLabel} onClick={e => { e.stopPropagation(); nav!.onPrev() }}>‹</button>
        <button type="button" className="image-popup-nav next" aria-label={nav!.nextLabel} onClick={e => { e.stopPropagation(); nav!.onNext() }}>›</button>
        <span className="image-popup-count" role="status">{nav!.counter}</span>
      </>}
    </dialog>
  // Only explicitly opted-in returned images skip the global cloned exit.
  return createPortal(transition?content:<PopExit>{content}</PopExit>,document.body)
}
