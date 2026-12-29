// 气泡里那段字：听写往里写，用户也往里改（2026-12-21）。规矩在 spokenText.ts，这里只管什么时候该做哪一步。
//   · 光标一动（点、选、打字）就下一个新落点并告诉录音那边，之后说的话归它；录音不停；
//   · 输入法正在选字、鼠标正按着选字时，听写结果先等一等再写进来 —— 这时候动框里的字会打断用户；
//   · 还在录时点发送：先停、等最后几个字定下来，再把整段交出去。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { DROP_TEXT_MAX, isListening, type DropVoice } from '../../shared/islandDrop.ts'
import { restoreAll, swapBack } from '../../shared/voiceTidied.ts'
import { anchor, edit, hear, newDoc, settle, type SpokenDoc } from './spokenText.ts'

/** 发送时还在录音：最多等这么久 */
const SETTLE_MS = 4000

export interface SpokenText {
  doc: SpokenDoc
  listening: boolean
  /** 点了发送、在等最后几个字 */
  waiting: boolean
  typed(text: string, sel: [number, number]): void
  moved(sel: [number, number]): void
  /** 先别往框里写（输入法选字、鼠标选字） */
  hold(on: boolean): void
  mic(on: boolean): void
  send(): void
  /** 有整理过的句子还在框里 */
  tidied: boolean
  restore(): void
  /** 在光标处下落点，返回它的号（选对话时要带给录音那边） */
  land(): number
}

export function useSpokenText(voice: DropVoice, open: boolean): SpokenText {
  const [doc, setDoc] = useState<SpokenDoc>(() => newDoc())
  const now = useRef(doc)
  const latest = useRef(voice)
  latest.current = voice
  const held = useRef(false)
  const live = useRef(false)
  const [waiting, setWaiting] = useState(false)
  const listening = isListening(voice.phase)

  const put = (d: SpokenDoc): void => { if (d !== now.current) { now.current = d; setDoc(d) } }
  const land = useCallback((): number => { put(anchor(now.current)); return now.current.top }, [])
  const relocate = useCallback((): void => { if (live.current && !held.current) window.island.drop?.({ op: 'at', at: land() }) }, [land])
  const catchUp = useCallback((): void => {
    if (held.current) return
    const v = latest.current
    const on = isListening(v.phase)
    // 从点开麦克风到真的开起来之间用户动过光标：落点跟过去
    const s = now.current.spans.at(-1)
    const [a, b] = now.current.sel
    const strayed = on && !live.current && !!s && !s.heard && (s.start !== a || s.end !== b)
    if (on || live.current) put(hear(now.current, v.takes))
    if (!on && live.current) put(settle(now.current))
    live.current = on
    if (strayed) relocate()
  }, [relocate])
  useLayoutEffect(catchUp, [voice, catchUp])

  const typed = useCallback((text: string, sel: [number, number]): void => { put(edit(now.current, text, sel)); relocate() }, [relocate])
  const moved = useCallback((sel: [number, number]): void => {
    const [a, b] = now.current.sel
    if (sel[0] === a && sel[1] === b) return
    put({ ...now.current, sel }); relocate()
  }, [relocate])
  const hold = useCallback((on: boolean): void => {
    if (held.current === on) return
    held.current = on
    if (!on) { relocate(); catchUp() } // 先下落点：等着的字归之前那个，不会跟到新位置来
  }, [relocate, catchUp])

  const give = useCallback((): void => window.island.drop?.({ op: 'send', text: now.current.text.slice(0, DROP_TEXT_MAX) }), [])
  const mic = useCallback((on: boolean): void => window.island.drop?.(on ? { op: 'mic', on, at: land() } : { op: 'mic', on }), [land])
  const send = useCallback((): void => {
    if (!live.current) { give(); return }
    hold(false)
    setWaiting(true)
    mic(false)
  }, [give, hold, mic])
  useEffect(() => {
    if (!waiting) return
    if (!open) { setWaiting(false); return }
    if (!listening) { setWaiting(false); give(); return }
    const t = window.setTimeout(() => { setWaiting(false); give() }, SETTLE_MS)
    return () => window.clearTimeout(t)
  }, [waiting, open, listening, give])

  // 换回去的那批不再认：原话里往往就包着整理后的那句，再点会换第二遍
  const all = voice.takes.flatMap((t) => t.tidied ?? [])
  const [undone, setUndone] = useState<readonly string[]>([])
  const left = all.filter((t) => !undone.includes(t.said) && swapBack(doc.text, t))
  const restore = (): void => {
    const text = restoreAll(now.current.text, left)
    setUndone((u) => [...u, ...left.map((t) => t.said)])
    typed(text, [text.length, text.length])
  }

  return { tidied: left.length > 0, restore, doc, listening, waiting, typed, moved, hold, mic, send, land }
}
