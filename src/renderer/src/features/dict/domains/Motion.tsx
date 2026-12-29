import { useRef } from 'react'
import { useOnElement } from '../../../ui/effects.ts'

/** 舞台上的一张动图。外层用 key 换图 = 换一个 svg 节点，动画自然从头放 */
export function Motion({ svg, still }: { svg: string; still: number }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useOnElement(ref, (el) => {
    const s = el.querySelector('svg')
    if (!s || !window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    s.setCurrentTime(still)
    s.pauseAnimations()
  })
  return <div ref={ref} className="dom-motion" dangerouslySetInnerHTML={{ __html: svg }} />
}
