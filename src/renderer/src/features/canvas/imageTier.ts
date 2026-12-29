// 画布图片节点按显示尺寸取缩略图档位（2026-10-22，画布流畅度 P4；主进程见 src/main/canvas/imageThumbs.ts）。
//
// 要多宽 = 节点内容区宽（未变换的布局宽）× 画布落定缩放 × 图内放大倍数 × DPR；取不小于它的最小一档，超过最大档就要原图。
// 落定缩放只在手势停下后才变，所以平移 / 捏合途中不换图；换档时先在后台解码好再换 src，不闪。
// 最大化（.is-max）时节点按屏幕 1:1 铺满，画布缩放不算。

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useStore } from '../../store'
import { easfileUrl } from './media'
import { IMAGE_TIERS, pickImageTier } from './imageTierPick'

export { IMAGE_TIERS, pickImageTier }

let tiersOff: boolean | null = null
/** 应急关闭：localStorage['eas.imageTiers']='0'（重载生效）→ 一律原图 */
function tiersDisabled(): boolean {
  if (tiersOff === null) {
    try {
      tiersOff = localStorage.getItem('eas.imageTiers') === '0'
    } catch {
      tiersOff = false
    }
  }
  return tiersOff
}

export function tieredSrc(path: string, revision: number, tier: number | null): string {
  const base = `${easfileUrl(path)}?artifact=${revision}`
  return tier && !tiersDisabled() ? `${base}&w=${tier}` : base
}

/** 返回 <img> 该用的 src；换档时后台解码好才切 */
export function useTieredImageSrc(boxRef: RefObject<HTMLElement | null>, path: string | null, revision: number, zoom: number): string | null {
  const canvasScale = useStore((s) => s.canvasCommittedScale)
  const [boxW, setBoxW] = useState(0)
  const [src, setSrc] = useState<string | null>(null)
  const shown = useRef<{ path: string | null; src: string | null }>({ path: null, src: null })

  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    const ro = new ResizeObserver(() => setBoxW(box.clientWidth))
    ro.observe(box)
    setBoxW(box.clientWidth)
    return () => ro.disconnect()
  }, [boxRef, path === null])

  useLayoutEffect(() => {
    if (!path) return
    const box = boxRef.current
    const inMax = !!box?.closest('.is-max')
    const k = inMax ? 1 : canvasScale
    const w = (boxW || box?.clientWidth || 0) * k * Math.max(1, zoom) * (window.devicePixelRatio || 1)
    const next = tieredSrc(path, revision, boxW || box?.clientWidth ? pickImageTier(w) : IMAGE_TIERS[1])
    if (next === shown.current.src) return
    // 换了一张图（或第一次）：直接上，不等
    if (shown.current.path !== path || !shown.current.src) {
      shown.current = { path, src: next }
      setSrc(next)
      return
    }
    // 同一张图换档：后台解码好再换，旧档先顶着
    let alive = true
    const im = new Image()
    im.src = next
    const swap = (): void => {
      if (!alive) return
      shown.current = { path, src: next }
      setSrc(next)
    }
    im.decode().then(swap, swap)
    return () => {
      alive = false
    }
  }, [path, revision, canvasScale, zoom, boxW, boxRef])

  return path ? src : null
}
