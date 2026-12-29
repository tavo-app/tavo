// 小E 形象（首启引导 v2，任务 2）：底图 + 口型 / 闭眼贴片，来自自媒体的 MeshAvatar，规格见可交互 demo 的 mountAv。
// 取景（crop）= 在 917×1024 原图上裁一块，贴片按原图坐标换算成百分比定位；口型由 mouth 切 opacity，眨眼组件自己随机。
import { useEffect, useState, type CSSProperties } from 'react'
import rig from '../../assets/xiaoe/rig.json'
import './xiaoeAvatar.css'

export type Mouth = '' | 'a' | 'h' | 'i' | 'o'
type Crop = 'bust' | 'face'

const urls = import.meta.glob('../../assets/xiaoe/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const imgUrl = (file: string): string => urls[`../../assets/xiaoe/${file}`] ?? ''

const pct = (n: number): string => `${n * 100}%`

/** 眨眼：2.6–5.2s 随机一次，闭眼 120ms；减弱动效下不眨 */
function useBlink(): boolean {
  const [closed, setClosed] = useState(false)
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    let t = 0
    const wait = (): void => {
      t = window.setTimeout(() => {
        setClosed(true)
        t = window.setTimeout(() => {
          setClosed(false)
          wait()
        }, 120)
      }, 2600 + Math.random() * 2600)
    }
    wait()
    return () => window.clearTimeout(t)
  }, [])
  return closed
}

export function XiaoeAvatar({
  crop,
  mouth,
  eyesClosed,
  round,
  className
}: {
  crop: Crop
  mouth: Mouth
  /** 外部强制闭眼（如睡着）；不传则由组件自己眨 */
  eyesClosed?: boolean
  round?: boolean
  className?: string
}): React.JSX.Element {
  const blink = useBlink()
  const closed = eyesClosed ?? blink
  const [x, y, w, h] = rig.crops[crop] as [number, number, number, number]
  const stage: CSSProperties = { width: pct(rig.W / w), height: pct(rig.H / h), left: pct(-x / w), top: pct(-y / h) }
  const box = (px: number, py: number, pw: number, ph: number): CSSProperties => ({
    left: pct(px / rig.W),
    top: pct(py / rig.H),
    width: pct(pw / rig.W),
    height: pct(ph / rig.H)
  })
  return (
    <span
      className={`xiaoe-av${round ? ' round' : ''}${className ? ` ${className}` : ''}`}
      style={{ aspectRatio: `${w} / ${h}` }}
      data-crop={crop}
      aria-hidden="true"
    >
      <span className="xiaoe-av-stage" style={stage}>
        <img src={imgUrl('base.webp')} alt="" draggable={false} style={box(0, 0, rig.W, rig.H)} />
        {rig.parts.map((p) => {
          const on = p.k.startsWith('m-') ? p.k === `m-${mouth}` : closed
          return (
            <img
              key={p.file}
              className="xiaoe-av-part"
              src={imgUrl(p.file)}
              alt=""
              draggable={false}
              style={{ ...box(p.x, p.y, p.w, p.h), opacity: on ? 1 : 0 }}
            />
          )
        })}
      </span>
    </span>
  )
}
