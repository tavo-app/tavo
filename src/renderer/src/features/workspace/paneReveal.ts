// 切画布空间 / 切回画布时，对话和终端一拍放出一个，离视野中心近的先出（2026-12-22）。
// 为什么：它们切走时只是藏着（display:none，不卸载），切回来同一帧全放出来，十来段长对话要一起重算样式、一起排版，界面卡住半秒以上。
import { useState } from 'react'
import { useInterval } from '../../ui/effects.ts'

interface Box { left: number; top: number; w: number; h: number; scale: number; maximized?: boolean }

const TICK_MS = 16

/** 先放哪几个：最大化的永远在，其余按离视野中心的距离取前 n 个。不改原来的顺序 */
export function nearest<T extends Box>(all: ReadonlyMap<string, T>, n: number, view: { w: number; h: number }): Map<string, T> {
  const far = (b: T): number => b.maximized ? -1 : Math.hypot(b.left + b.w * b.scale / 2 - view.w / 2, b.top + b.h * b.scale / 2 - view.h / 2)
  const keep = new Set([...all].sort((a, b) => far(a[1]) - far(b[1])).slice(0, n).map(([id]) => id))
  return new Map([...all].filter(([id]) => keep.has(id)))
}

/** scene 变了（换空间、换视图）就从一个重新放起；放完以后原样返回 all，平移缩放不多做任何事 */
export function useStagedReveal<T extends Box>(all: Map<string, T>, scene: string): Map<string, T> {
  const [kept, setStage] = useState({ scene, n: 1 })
  // 换场景的那次渲染里就只能放一个，等下一次就已经全放出来了
  const stage = kept.scene === scene ? kept : { scene, n: 1 }
  if (stage !== kept) setStage(stage)
  const done = stage.n >= all.size
  useInterval(() => setStage((old) => ({ ...old, n: old.n >= all.size ? Infinity : old.n + 1 })), stage.n === Infinity ? null : TICK_MS)
  if (done) return all
  const el = document.querySelector('.canvas-viewport')
  return nearest(all, stage.n, { w: el?.clientWidth || window.innerWidth, h: el?.clientHeight || window.innerHeight })
}
