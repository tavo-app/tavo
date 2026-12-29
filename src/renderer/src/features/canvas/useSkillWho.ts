// 「最近几次是谁用的」：打开用量页先读上次统计好的；点「一键统计」才扫本机对话记录（主进程的扫描线程里跑）。
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SkillWhoData } from '../../../../shared/types'

export function useSkillWho(): { who: SkillWhoData | null; scanning: boolean; scan: () => Promise<SkillWhoData | null>; reset: () => void } {
  const [who, setWho] = useState<SkillWhoData | null>(null)
  const [scanning, setScanning] = useState(false)
  const seq = useRef(0) // 晚到的旧结果不盖新的：读上次的 / 扫描 / 清空各占一个号
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    const id = ++seq.current
    window.api.skillUsage.who().then((d) => { if (alive.current && seq.current === id) setWho(d) }).catch(() => undefined) // 读不到就当还没统计过
    return () => { alive.current = false }
  }, [])
  /** 回 null = 没扫成 */
  const scan = useCallback(async (): Promise<SkillWhoData | null> => {
    const id = ++seq.current
    setScanning(true)
    try {
      const d = await window.api.skillUsage.scanWho()
      if (alive.current && seq.current === id) setWho(d)
      return d
    } catch { return null } finally { if (alive.current) setScanning(false) }
  }, [])
  const reset = useCallback((): void => { seq.current++; setWho(null) }, [])
  return { who, scanning, scan, reset }
}
