// 低倍缩放内容 LOD 的遮罩（规则见 contentLod.ts）。
// 内容区自己 `content-visibility: hidden`（里面的东西全被跳过），所以遮罩不能放在内容区里，
// 放在节点外壳里作内容区的兄弟，按内容区的 offset 几何盖上去。不收指针：点它 = 点下面的节点（选中后自动恢复活内容）。

import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react'
import { useStore } from '../../store'

export function LodCover({
  bodyRef,
  mode,
  url,
  name
}: {
  bodyRef: RefObject<HTMLElement | null>
  mode: 'live' | 'snap' | 'tiny'
  url: string | null
  name: string
}): JSX.Element | null {
  // 名字按屏幕尺寸显示（反向抵掉画布缩放）：只订阅落定缩放，手势停了才变
  const k = useStore((s) => 1 / Math.max(0.2, s.canvasCommittedScale))
  const [box, setBox] = useState<{ top: number; left: number; width: number; height: number } | null>(null)
  useLayoutEffect(() => {
    if (mode === 'live') return
    const b = bodyRef.current
    if (!b) return
    const measure = (): void => {
      const next = { top: b.offsetTop, left: b.offsetLeft, width: b.offsetWidth, height: b.offsetHeight }
      setBox((cur) => (cur && cur.top === next.top && cur.left === next.left && cur.width === next.width && cur.height === next.height ? cur : next))
    }
    measure()
    // 头部变高（改名框、角标）会挤小内容区：跟着重量
    const ro = new ResizeObserver(measure)
    ro.observe(b)
    return () => ro.disconnect()
  }, [mode, bodyRef])
  if (mode === 'live' || !box) return null
  return (
    <div className="lod-cover" data-mode={mode} data-testid="lod-cover" aria-hidden="true" style={{ ...box, '--lod-k': k } as CSSProperties}>
      {url ? <img src={url} alt="" draggable={false} /> : <span className="lod-name">{name}</span>}
    </div>
  )
}
