import { useEffect, useRef } from 'react'
import { canControlDesktop } from '../../../../shared/agentIds'
import { useT } from '../../i18n.ts'
import { ComputerUseIcon } from '../../ui/Icons'
import { desktopMic, onDesktopLevel, onDesktopMic, stopDesktopVoice } from '../voice/desktopVoice'
import { armedBack, armedLeft, beginDesktop, endDesktop, holdDesktopSession, leaveWhenListening, useDesktop, wireDesktop } from './desktopStore'
import { armedFor, desktopTalk, saidCount } from './desktopView'

type Turns = Parameters<typeof desktopTalk>[0]
const NONE: Turns = []
const TALK_MS = 120

export function useDesktopItem(allowed: boolean, chatKey: string, cli: string | undefined, sessionId: string | null): { id: string; label: string; icon: JSX.Element; onSelect: () => void }[] {
  const tr = useT()
  const enabled = useDesktop(s => !!s.state?.enabled) && allowed && !!cli && canControlDesktop(cli)
  const on = useDesktop(s => sessionId ? s.state?.active === sessionId : s.armed?.key === chatKey)
  useEffect(wireDesktop, [])
  return enabled ? [{ id: 'desktop', label: tr(on ? 'desktop.button.stop' : 'desktop.button.start'), icon: <ComputerUseIcon size={14} aria-hidden="true" />, onSelect: () => { if (on) endDesktop(chatKey); else void beginDesktop(chatKey) } }] : []
}

/** busy：对话里 = AI 在忙；开始页 = 第一条正在发出去 */
export function DesktopLink({ chatKey, sessionId, title, busy, turns = NONE, approving = false }: { chatKey: string; sessionId: string | null; title: string; busy: boolean; turns?: Turns; approving?: boolean }): null {
  const tr = useT()
  const active = useDesktop(s => !!sessionId && s.state?.active === sessionId)
  const armed = useDesktop(s => !sessionId && s.armed?.key === chatKey)
  const on = active || armed
  /** 开始时已经说过几句：小条只放之后的 */
  const from = useRef(0)
  const latest = useRef(turns); latest.current = turns

  useEffect(() => {
    if (!sessionId) { armedBack(chatKey); return () => armedLeft(chatKey) }
    const off = holdDesktopSession(chatKey, sessionId)
    const a = useDesktop.getState().armed
    // 先作废「没换成就取消」的计时：主进程正忙着起会话，开始那一下可能要好几秒才回
    if (armedFor(a, chatKey, Date.now())) { from.current = -1; armedBack(chatKey); void beginDesktop(chatKey) }
    else if (a?.key === chatKey) endDesktop(chatKey)
    return off
  }, [chatKey, sessionId])

  // 停了（小条上点的、锁屏、权限被关）：麦克风跟着关；权限没了就说清楚差哪一项
  const was = useRef(false)
  useEffect(() => {
    if (!was.current && active) from.current = from.current < 0 ? 0 : saidCount(latest.current)
    if (was.current && !active) {
      stopDesktopVoice(chatKey)
      const s = useDesktop.getState()
      if (s.state?.ended === 'failed' && s.state.missing.length && !s.notice) useDesktop.setState({ notice: { why: 'permission', key: chatKey } })
    }
    was.current = active
  }, [active, chatKey])

  // 开始页的第一条没发出去（没登录、起不来）：原因写在主窗口里，把它叫回来
  const sending = useRef(false)
  useEffect(() => {
    const failed = armed && sending.current && !busy
    sending.current = busy
    if (!failed) return
    const t = setTimeout(() => void window.api.desktop.back(), 600)
    return () => clearTimeout(t)
  }, [armed, busy])

  // 小条：在听 / AI 在忙 / 等你说，加上最近一轮说的话
  const tell = useRef<() => void>(() => {})
  tell.current = () => {
    const mic = desktopMic(chatKey)
    leaveWhenListening(chatKey, !!mic?.on)
    const heard = mic?.on ? mic.heard : ''
    const talk = desktopTalk(turns, Math.max(0, from.current))
    const reply = approving || talk.needs === 'card' ? tr('desktop.bar.needsYou') : talk.needs === 'failed' ? tr('desktop.bar.failed') : talk.reply
    void window.api.desktop.voice(sessionId ?? '', heard ? 'listening' : busy ? 'thinking' : mic?.on ? 'listening' : 'idle', heard, talk.said, reply, !!mic?.on, title)
  }
  // 回答是一点点流出来的：攒一下再转。计时已经在走就不重来，不然字来得密时一直轮不到
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => { if (on && !timer.current) timer.current = setTimeout(() => { timer.current = null; tell.current() }, TALK_MS) }, [on, sessionId, busy, turns, approving, title, tr])
  useEffect(() => {
    if (!on) return
    const offMic = onDesktopMic(() => tell.current())
    const offLevel = onDesktopLevel(chatKey, (level, bands) => window.api.desktop.level(sessionId ?? '', level, bands))
    return () => { offMic(); offLevel(); if (timer.current) { clearTimeout(timer.current); timer.current = null } }
  }, [on, chatKey, sessionId])
  return null
}
