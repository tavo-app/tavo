import { useT } from '../../i18n.ts'
// 画布图片节点：把同文件夹下所有图片读进来，左右切换 + 宫格阵列查看 + 单图缩放。
// 图片经 easfile:// 直接由 <img> 加载（含 gif/webp 动图原生播放，且不受 50MB base64 限制）。
//
// 缩放（2026-09-16）：双击放大到点 / 再双击复位；放大后拖动平移；底部 +/−/复位 + 显示 %。
// 滚轮缩放**只在节点选中或最大化时生效**——`active` 由 CanvasFileNode / CanvasFreeFileNode
// 传入（selected || isMax）。2026-11-08 之前这里没判 active，滚轮/双击对任何悬停到的图片
// 节点都生效，跟「缩放永远归画布，不看选中」那条平移/缩放约定（wheelPassthrough.ts）撞车：
// 鼠标划过没选中的缩略图想缩画布，结果画布缩的同时图片内部 scale 也被改了。

import { useRef, useState } from 'react'
import { ChevronLeftIcon, ChevronRightIcon, CanvasIcon, CloseIcon } from '../../ui/Icons'
import { isImagePath } from './media'
import { IMAGE_TIERS, tieredSrc, useTieredImageSrc } from './imageTier'
import { useOwnedWheel } from './useOwnedWheel.ts'
import { wheelZoomFactor } from './zoomMath.ts'
import { useRequest } from '../../ui/effects.ts'

const SCALE_MIN = 1
const SCALE_MAX = 8
const FILL = { scale: 1, tx: 0, ty: 0 }

export function CanvasImageViewer({ filePath, revision = 0, active = false }: { filePath: string | null; revision?: number; active?: boolean }): JSX.Element {
  const tr = useT()
  // 读所属文件夹里的全部图片。没读回来、读不到、一张都没有时就只有自己
  const folder = useRequest(filePath, async () => {
    const entries = await window.api.fs.readDir(filePath!.slice(0, filePath!.lastIndexOf('/')))
    return entries
      .filter((e) => !e.isDir && isImagePath(e.path))
      .map((e) => e.path)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  })
  // 切到的是哪一张。记下是从哪个文件切过去的：节点换了文件就不算数，回到新文件自己
  const [picked, setPicked] = useState<{ from: string | null; path: string } | null>(null)
  if (picked && picked.from !== filePath) setPicked(null)
  const list = folder.data?.length ? folder.data : filePath ? [filePath] : []
  const index = Math.max(0, list.indexOf(picked?.path ?? filePath ?? ''))
  const cur = list[index]
  const [grid, setGrid] = useState(false)

  // 缩放态：scale=1 是「铺满」基线；tx/ty 是放大后拖动的平移量（像素）。
  // of 是这份缩放属于谁：换图 / 进出宫格都回到铺满，别把上一张的缩放带过来
  const of = `${grid ? 'grid' : 'one'}:${cur}`
  const [view, setView] = useState({ of, ...FILL })
  if (view.of !== of) setView({ of, ...FILL })
  const { scale, tx, ty } = view
  const boxRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null)

  const reset = (): void => setView({ of, ...FILL })

  // 按显示尺寸取缩略图档位（imageTier.ts，画布流畅度 P4）：hook 要在下面的提前 return 之前
  const tierSrc = useTieredImageSrc(boxRef, grid ? null : cur ?? null, revision, scale)

  // 以容器内某点 (cx,cy 相对容器中心) 为锚点缩放，锚点在屏幕上不动。
  // 从最新值接着算：滚轮是原生监听，一帧里来好几下时组件还没重渲染，不能用这次渲染里的 scale
  const zoomTo = (next: (scale: number) => number, cx = 0, cy = 0): void =>
    setView((c) => {
      const s = Math.max(SCALE_MIN, Math.min(SCALE_MAX, next(c.scale)))
      if (s === 1) return { of: c.of, ...FILL }
      return { of: c.of, scale: s, tx: clampPan(cx - (cx - c.tx) * (s / c.scale), s, 'x'), ty: clampPan(cy - (cy - c.ty) * (s / c.scale), s, 'y') }
    })
  // 平移夹取：让缩放后的图片不至于整块拖出容器（留住中心一带）
  const clampPan = (v: number, s: number, axis: 'x' | 'y'): number => {
    const box = boxRef.current
    if (!box) return v
    const half = ((axis === 'x' ? box.clientWidth : box.clientHeight) * (s - 1)) / 2
    return Math.max(-half, Math.min(half, v))
  }
  const relCenter = (e: { clientX: number; clientY: number }): { cx: number; cy: number } => {
    const r = boxRef.current!.getBoundingClientRect()
    return { cx: e.clientX - r.left - r.width / 2, cy: e.clientY - r.top - r.height / 2 }
  }

  // 没选中也没最大化：不挂，滚轮 / 捏合归画布。激活时滚轮与捏合都归图片，画板一下都收不到（2026-11-23，见 useOwnedWheel）。
  // 捏合的步长很小（一下 ±1~10），用全项目那份 wheelZoomFactor；滚轮沿用原来的手感。
  useOwnedWheel(boxRef, active && !grid && !!filePath, (e) => {
    const { cx, cy } = relCenter(e)
    const by = e.ctrlKey ? wheelZoomFactor(e) : Math.exp(-e.deltaY * 0.0015)
    zoomTo((s) => s * by, cx, cy)
  })

  if (!filePath) return <div className="pane-placeholder">{tr('canvas.image.none')}</div>
  const show = (path: string): void => setPicked({ from: filePath, path })
  const go = (d: number): void => show(list[(index + d + list.length) % list.length])

  const onDblClick = (e: React.MouseEvent): void => {
    if (!active) return
    if (scale > 1) { reset(); return }
    const { cx, cy } = relCenter(e)
    zoomTo(() => 2, cx, cy)
  }
  const onPointerDown = (e: React.PointerEvent): void => {
    if (scale <= 1 || e.button !== 0) return // 铺满时不拦，交给节点/画布；中键是平移画板，不能同时拖图
    if ((e.target as HTMLElement).closest('button, .civ-zoom')) return // 控件点击不是拖图，比例数字不能被 pointer capture 重定向
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, y: e.clientY, tx, ty }
  }
  const onPointerMove = (e: React.PointerEvent): void => {
    if (!drag.current) return
    e.stopPropagation()
    const d = drag.current
    const tx = clampPan(d.tx + (e.clientX - d.x), scale, 'x')
    const ty = clampPan(d.ty + (e.clientY - d.y), scale, 'y')
    setView((v) => ({ ...v, tx, ty }))
  }
  const onPointerUp = (e: React.PointerEvent): void => {
    if (!drag.current) return
    drag.current = null
    try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* 已释放 */ }
  }

  if (grid) {
    return (
      <div className="civ-grid">
        <button className="civ-grid-close" data-tip={tr('canvas.image.backToSingle')} onClick={() => setGrid(false)}>
          <CloseIcon size={14} />
        </button>
        <div className="civ-grid-scroll">
          {list.map((p, i) => (
            <button
              key={p}
              className={`civ-cell${i === index ? ' cur' : ''}`}
              data-tip={p.split('/').pop()}
              onClick={() => {
                show(p)
                setGrid(false)
              }}
            >
              <img src={tieredSrc(p, revision, IMAGE_TIERS[0])} loading="lazy" decoding="async" draggable={false} />
            </button>
          ))}
        </div>
      </div>
    )
  }

  const zoomed = scale > 1
  return (
    <div
      className={`civ${zoomed ? ' zoomed' : ''}`}
      ref={boxRef}
      onDoubleClick={onDblClick}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <img
        className="civ-img"
        src={tierSrc ?? undefined}
        draggable={false}
        style={{ transform: `translate(${tx}px, ${ty}px) scale(${scale})` }}
      />
      {list.length > 1 && !zoomed && (
        <>
          <button className="civ-nav left" data-tip={tr('canvas.image.prev')} onClick={() => go(-1)}>
            <ChevronLeftIcon size={16} />
          </button>
          <button className="civ-nav right" data-tip={tr('canvas.image.next')} onClick={() => go(1)}>
            <ChevronRightIcon size={16} />
          </button>
        </>
      )}
      <div className="civ-bar">
        <button className="civ-btn" data-tip={tr('canvas.image.grid')} onClick={() => setGrid(true)}>
          <CanvasIcon size={14} />
        </button>
        <span className="civ-sep" />
        <button className="civ-btn" data-tip={tr('canvas.stage.zoomOut')} onClick={() => zoomTo((s) => s / 1.4)}>−</button>
        <span className="civ-zoom" data-tip={tr('canvas.image.resetTip')} onClick={reset} onDoubleClick={(e) => e.stopPropagation()}>{Math.round(scale * 100)}%</span>
        <button className="civ-btn" data-tip={tr('canvas.stage.zoomIn')} onClick={() => zoomTo((s) => s * 1.4)}>＋</button>
        <span className="civ-sep" />
        <span className="civ-count">
          {index + 1} / {list.length}
        </span>
        <span className="civ-name">{cur?.split('/').pop()}</span>
      </div>
    </div>
  )
}
