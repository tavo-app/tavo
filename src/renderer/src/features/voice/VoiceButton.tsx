import { VoiceRun } from './voiceRun'
import { voiceRouter,isOwnedVoiceTarget } from './voiceRouter'
import { spokenAfter } from './voiceTarget'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useLatest } from '../../ui/effects'
import { MicIcon } from '../../ui/Icons'
import { PopExit } from '../../ui/PopExit'
import { VoiceCapture } from './voiceCapture'
import { VOICE_BAND_LAYOUT, VOICE_GLOW_HOSTS, fmtElapsed, splitInterim } from './voicePill'
import { claimVoiceStopper, clearVoiceStopper, keepVoiceOnSend } from './voiceControl'
import { VoiceAutoSend, getAutoSend, getAutoWait, setAutoSend, setAutoWait, type AutoState, type AutoWait, type SendGate } from './voiceAutoSend'
import { leaveVoice, takeVoice } from './voiceHandoff'
import { askVoiceModel, forgetVoiceStarter } from './voiceModelAsk'
import { offerDesktopVoice, reportDesktopLevel, reportDesktopVoice, settleDesktopVoice, wantsDesktopVoice } from './desktopVoice'
import { VoiceTidy, restoreInto, type VoiceContext } from './voiceTidy.ts'
import { VoiceTidySettings } from './VoiceTidySettings'
import type { Tidied } from '../../../../shared/voiceTidied.ts'
import { HelpTip } from '../../ui/HelpTip'
import { Switch } from '../../ui/Switch'
import { Segmented } from '../../ui/Segmented'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import './voice.css'
import { track } from '../notify/track'
import { t as tr } from '../../i18n.ts'
import { isCommitEnter } from '../../ui/imeEnter.ts'

/** 启动超过这么久才浮出「正在启动语音输入…」气泡（按钮转圈不等） */
export const STARTING_BUBBLE_MS = 300
/** 「恢复原话」留多久（从最后一句整理完算起） */
const RESTORE_MS = 12_000
/** 给用户看的失败原因：Error 只取 message（不要「Error: 」前缀），别的照原样转成文字 */
const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export function VoiceButton({
  ptyId,
  scale = 1,
  inline = false,
  onText,
  editorRef,
  bindToEditor: bind = false,
  strictEditorTarget = false,
  onCaptureBusyChange,
  autoSend,
  defer = false,
  handoffKey,
  context
}: {
  /** 认词用：项目目录和当前对话的文字（voiceTidy.ts）。不给就只认自己加的词和常见工具名 */
  context?: VoiceContext
  /** 说完自动发送的出口：给了，语音设置里才有这一项 */
  autoSend?: { gate: () => SendGate; send: () => void }
  /** 一条消息正在交出去、输入框这会儿写不进字（或写了会被清掉）：听到的先攒着 */
  defer?: boolean
  /** 同一段对话换了输入框组件时按它交接 */
  handoffKey?: string
  ptyId: string
  /** Bind capture/finals to the initiating editor instead of following cross-pane focus. */
  bindToEditor?:boolean
  /** Bind both dictation and manual recovery of held text to this editor, never to another focused input. */
  strictEditorTarget?: boolean
  /** Local capture only: true from click through startup, recording and final-segment insertion. */
  onCaptureBusyChange?: (busy: boolean) => void
  editorRef?: { readonly current: HTMLElement | null }
  /** 画布终端的落定缩放比：按它整体缩放，跟终端内容（字号缩放）保持相对静止 */
  scale?: number
  /** 嵌在输入框里（不再绝对定位到面板右下角，改为跟发送按钮并排） */
  inline?: boolean
  /** 收到定稿文字。给了就不再直接写 PTY */
  onText?: (text: string) => void
}): JSX.Element {
  const bindToEditor = bind || strictEditorTarget
  const busyCallback = useLatest(onCaptureBusyChange)
  const captureBusy = useRef(false)
  const reportBusy = (busy: boolean): void => {
    if (captureBusy.current === busy) return
    captureBusy.current = busy
    busyCallback.current?.(busy)
  }
  const [rec, setRec] = useState(false)
  const [initializing, setInitializing] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [held, setHeld] = useState<{text:string; id:string}[]>([])
  const [mode, setMode] = useState<'standard' | 'strong' | 'basic'>(() => {
    const saved = localStorage.getItem('voice-filter-mode')
    return saved === 'strong' || saved === 'basic' ? saved : 'standard'
  })
  const [interim, setInterim] = useState('')
  const [finishing, setFinishing] = useState(false)
  const [slowStart, setSlowStart] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [autoOn, setAutoOn] = useState(getAutoSend)
  const [autoWait, setAutoWaitState] = useState<AutoWait>(getAutoWait)
  const [autoState, setAutoState] = useState<AutoState>({ k: 'idle' })
  const [idleStopped, setIdleStopped] = useState(false)
  const capRef = useRef<VoiceCapture | null>(null)
  const btnRef = useRef<HTMLButtonElement | null>(null)
  /** 采音线程写、动画帧读：不进 React state，不然每 128ms 整个按钮重渲染一次 */
  const levelRef = useRef(0)
  const bandsRef = useRef<number[]>([])
  const [elapsed, setElapsed] = useState(0)
  const prevInterim = useRef('')
  const heldRef = useRef<string[]>([])
  const liveRef = useRef('')
  /** defer 期间定稿的字 */
  const deferredRef = useRef<string[]>([])
  const showInterim = (): void => setInterim(deferredRef.current.join('') + heldRef.current.join('') + liveRef.current)
  const resetInterim = (): void => { heldRef.current = []; liveRef.current = ''; setInterim('') }
  // 定稿已插进正文：排队的最早一句出队；没排队（停止时的尾句）就清掉正在说的这句
  const settleFinal = (): void => { if (heldRef.current.length) heldRef.current.shift(); else liveRef.current = ''; showInterim() }
  const run =useRef(new VoiceRun()).current
  const stopping = useRef<Promise<void> | null>(null)
  const tidy = useRef<VoiceTidy | null>(null)
  tidy.current ??= new VoiceTidy()
  /** 这次录音里整理过、已经写进输入框的句子 */
  const tidied = useRef<(Tidied & { target: string })[]>([])
  const [restorable, setRestorable] = useState('')
  const restoreTimer = useRef(0)
  const forgetTidied = (): void => { window.clearTimeout(restoreTimer.current); tidied.current = []; setRestorable('') }
  const noteTidied = (t: Tidied & { target: string }): void => {
    tidied.current.push(t)
    setRestorable(tidied.current.map(x => x.said).join(''))
    window.clearTimeout(restoreTimer.current); restoreTimer.current = window.setTimeout(forgetTidied, RESTORE_MS)
  }
  const restoreSaid = (): void => {
    // 说着说着换过输入框：按各句自己的目标找，原来在哪就换在哪
    const box = (target: string): HTMLElement | null => isOwnedVoiceTarget(target, targetId) ? editorRef?.current ?? null
      : document.querySelector<HTMLElement>(`[data-voice-target^="${CSS.escape(target.split(':')[0])}:"]`)
    if (restoreInto(box, (el, text) => voiceRouter.deliver(el.dataset.voiceTarget ?? '', text), tidied.current)) auto.current!.landed()
    forgetTidied()
  }
  const starting = useRef(false)
  const targetId = useRef(crypto.randomUUID()).current
  const aliveRef = useRef(true)
  const composingRef = useRef(false)
  const pendingTextRef = useRef<string[]>([])
  const latest = useRef({ autoSend, defer, handoffKey, context })
  latest.current = { autoSend, defer, handoffKey, context }
  /** 这一次录音是不是「说完自动发送」：开麦那一刻定，中途不变 */
  const autoRef = useRef(false)
  const liveTarget = `${targetId}:live`
  const editorText = (): string => {
    const el = editorRef?.current as (HTMLElement & { value?: string }) | null | undefined
    return el?.value ?? el?.textContent ?? ''
  }
  const auto = useRef<VoiceAutoSend | null>(null)
  auto.current ??= new VoiceAutoSend({
    now: () => performance.now(),
    setTimer: (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (h) => window.clearTimeout(h as number),
    wait: getAutoWait,
    // 「然后，嗯」去掉以后看不出没说完，计时按原话算；框空了就是空了
    text: () => { const v = editorText(); return v.trim() ? v + tidy.current!.tail : v },
    // 输入法还没上屏、上一条还在交出去：都等一等
    gate: () => composingRef.current || latest.current.defer ? 'busy' : latest.current.autoSend?.gate() ?? 'blocked',
    onState: setAutoState,
    send: () => latest.current.autoSend?.send(),
    onIdle: () => { void idleStop.current() }
  })
  const idleStop = useRef<() => Promise<void>>(async () => {})

  // 定稿的去处。放 ref 里让下面几个 effect 不必把 onText 加进依赖——
  // 调用方每次渲染都会新建这个闭包，进依赖会让录音监听反复重挂。
  const emitRef = useRef<(t: string) => void>(() => {})
  emitRef.current = (t: string): void => {
    if (onText) {
      const el = editorRef?.current as (HTMLElement & { value?: string; selectionStart?: number | null }) | null | undefined
      onText(spokenAfter(el?.value?.slice(0, el.selectionStart ?? undefined) ?? '', t))
    }
    else window.api.pty.write(ptyId, t)
  }

  const routeFinal = (text: string, target: string, segment?: string, said = text): void => {
    if((bindToEditor||autoRef.current)&&!isOwnedVoiceTarget(target,targetId))return
    if (segment && voiceRouter.hasDelivered(segment)) return
    if (!voiceRouter.deliver(target, text, segment)) {
      const id = segment ?? crypto.randomUUID()
      setHeld(old => old.some(s => s.id === id) ? old : [...old,{text,id}])
    } else if (said !== text) noteTidied({ said, wrote: text, target })
  }

  // 录音时：partial 显灰色预览；final = 主进程检测到「停顿 ~1s」后就地出的定稿。
  // 用户不用点麦克风，也看不到任何处理态（识别发生在他停下来的那段静音里），可以接着说下一句。
  useEffect(() => {
    if (!rec) return
    const recordToken=run.token
    const offE = window.api.stt.onError((message) => {
      auto.current!.stop(); run.cancel(); clearVoiceStopper(stopOwner)
      capRef.current?.stop(); capRef.current = null
      setRec(false); resetInterim(); setErr(message)
      if (!stopping.current) reportBusy(false)
    })
    const offV = window.api.stt.onSpeech(state => { if (state === 'end') auto.current!.boundary(); else auto.current!.speech() })
    const offP = window.api.stt.onPartial((t) => {
      if (t) liveRef.current = t
      else if (liveRef.current) { heldRef.current.push(liveRef.current); liveRef.current = '' }
      showInterim()
    })
    const offF = window.api.stt.onFinal((said, target, segment) => {
      if(bindToEditor&&!run.valid(recordToken))return
      if (autoRef.current && !run.valid(recordToken)) return
      // 这一句没识别出字：只收掉它的预览，不写也不进暂存
      if (!said) { if (heldRef.current.length) { heldRef.current.shift(); showInterim() }; auto.current!.final(false); return }
      const t = tidy.current!.say(said)
      if (latest.current.handoffKey) settleDesktopVoice(latest.current.handoffKey, t)
      if (latest.current.defer && target && isOwnedVoiceTarget(target, targetId)) {
        deferredRef.current.push(spokenAfter(deferredRef.current.at(-1) ?? '', t)); settleFinal(); auto.current!.final(false); return
      }
      if (target) { routeFinal(t, target, segment, said); settleFinal(); auto.current!.final(true); return }
      if (t&&!bindToEditor) {
        if (composingRef.current) pendingTextRef.current.push(t)
        else emitRef.current(t)
      }
      settleFinal()
    })
    return () => {
      offE()
      offV()
      offP()
      offF()
    }
  }, [rec])

  useEffect(() => {
    if (!editorRef) return
    let revision = 0
    let off = (): void => {}
    const insert = (text: string): void | boolean => {
      const el = editorRef.current
      if (!el?.isConnected || el.hasAttribute('readonly') || el.hasAttribute('disabled') || el.getAttribute('contenteditable') === 'false' || el.getAttribute('type') === 'password') return false
      if (composingRef.current) pendingTextRef.current.push(text)
      else emitRef.current(text)
    }
    const offLive = voiceRouter.register(liveTarget, insert)
    const register = (): void => {
      off()
      const id = `${targetId}:${revision}`
      if (editorRef.current) editorRef.current.dataset.voiceTarget = id
      off = voiceRouter.register(id, insert)
    }
    register()
    const changed = (event: Event): void => {
      if (!editorRef.current?.contains(event.target as Node)) return
      if (pendingTextRef.current.length) {
        const texts = pendingTextRef.current.splice(0)
        setHeld(old => [...old,...texts.map(text => ({text,id:crypto.randomUUID()}))])
      }
      revision++; register(); focus()
      forgetTidied()
      auto.current!.edited()
    }
    const keyed = (event: KeyboardEvent): void => { if (editorRef.current?.contains(event.target as Node)) auto.current!.poke() }
    document.addEventListener('keydown', keyed, true)
    document.addEventListener('input', changed)
    document.addEventListener('voice:document-edit', changed)
    const focus = (): void => {
      const el = editorRef.current, active = document.activeElement
      if (el && (el === active || el.contains(active))) voiceRouter.focus(el.dataset.voiceTarget ?? '')
    }
    const discard = (): void => { pendingTextRef.current = []; forgetTidied() }
    document.addEventListener('voice:discard', discard)
    const begin = (e: CompositionEvent): void => { if (editorRef.current?.contains(e.target as Node)) composingRef.current = true }
    const end = (e: CompositionEvent): void => {
      if (!editorRef.current?.contains(e.target as Node)) return
      composingRef.current = false
      pendingTextRef.current.splice(0).forEach(t => emitRef.current(t))
    }
    document.addEventListener('focusin', focus)
    document.addEventListener('compositionstart', begin)
    document.addEventListener('compositionend', end)
    focus()
    return () => { offLive(); document.removeEventListener('keydown', keyed, true); document.removeEventListener('voice:document-edit', changed); document.removeEventListener('input', changed); document.removeEventListener('voice:discard', discard); if (editorRef.current?.dataset.voiceTarget?.startsWith(targetId)) delete editorRef.current.dataset.voiceTarget; off(); document.removeEventListener('focusin', focus); document.removeEventListener('compositionstart', begin); document.removeEventListener('compositionend', end) }
  }, [editorRef, targetId])

  // 「发送」→ 自动收麦，避免发出去之后麦克风还在偷偷录着。
  //
  // inline（嵌在输入框里）时把收麦函数登记出去，由发送方来调 —— 见 voiceControl.ts。
  // **不能再靠监听 Enter 键**：点发送按钮走的是 mousedown，根本没有 keydown，
  // 于是消息发出去了麦克风还录着，下一句话被接在后面。用户报的就是这个。
  const stopRef = useRef<(() => Promise<void>) | null>(null)
  const stopOwner = useRef(() => stopRef.current?.() ?? Promise.resolve()).current

  // 非 inline：这个按钮不属于任何输入框，用户是直接在终端里打字回车的，
  // 没有 send() 可以挂钩，只能听键盘。inline 时不装这个监听——那条路由上面的登记接管了。
  useEffect(() => {
    if (!rec || inline) return
    const onKey = (e: KeyboardEvent): void => {
      if (!isCommitEnter(e)) return
      void stopRef.current?.()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [rec, inline])

  // 卸载确保停掉采麦
  useEffect(
    () => { aliveRef.current = true; return () => {
      aliveRef.current = false; reportBusy(false)
      window.clearTimeout(restoreTimer.current)
      forgetVoiceStarter(startAgain); auto.current!.stop()
      run.cancel(); clearVoiceStopper(stopOwner)
      pendingTextRef.current = []
      capRef.current?.stop()
      const stopped = capRef.current || starting.current ? window.api.stt.stop().catch(() => null) : null
      const { defer: sending, handoffKey: key } = latest.current
      const waiting = deferredRef.current.splice(0)
      if (sending && key && (waiting.length || stopped)) leaveVoice({
        key, resume: autoRef.current && !!capRef.current,
        text: Promise.resolve(stopped).then(r => [...waiting, ...(r?.segments ?? []).filter(s => isOwnedVoiceTarget(s.targetId, targetId)).map(s => tidy.current!.say(s.text))].reduce((all, t) => all + spokenAfter(all, t), ''))
      })
    } },
    []
  )
  // 接过上一个输入框没说完的（空态 → 对话态）
  useEffect(() => {
    const h = takeVoice(handoffKey)
    if (!h) return
    void h.text.then(async text => {
      if (!aliveRef.current) return
      if (h.resume) await startRef.current(true)
      if (!text || !aliveRef.current) return
      emitRef.current(text)
      auto.current!.landed()
    })
  }, [])
  // 交出去了 / 没交成：把攒着的字写进来。框里还留着字 = 没交成（那条退回来了），不替用户重发
  useEffect(() => {
    if (defer || !deferredRef.current.length) return
    const kept = !!editorText().trim()
    emitRef.current(deferredRef.current.splice(0).join('')); showInterim()
    auto.current!.landed()
    if (kept) auto.current!.edited()
  }, [defer])

  // 录音计时：胶囊里的 00:00（2026-12-15 参考 Libraries.dev Voice 改版）
  useEffect(() => {
    if (!rec) return
    setElapsed(0); prevInterim.current = ''; heldRef.current = []; liveRef.current = ''
    const t0 = Date.now()
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [rec])

  // 录音时输入框底部的一条光：晕光拆成几股，每股对应一个频带（低频在中间、高频往两边），
  // 整体多高看响度、哪股高哪股矮看这一刻声音落在哪些频率上（暗色中性白光、亮色明亮彩光，颜色在 voice.css）。
  // 命令式挂到最近的输入卡片里，而不是渲染在按钮旁边：光要铺满整张卡片底部，按钮只占右下角一小块。
  // 终端输入框不出光（太窄，光会盖住命令文字），只有对话 / 助理 / Bot / 待办详情这几张卡片出。
  useEffect(() => {
    if (!rec || !inline) return
    const host = btnRef.current?.closest<HTMLElement>(VOICE_GLOW_HOSTS)
    if (!host) return
    const glow = document.createElement('div')
    glow.className = 'voice-glow'
    glow.setAttribute('aria-hidden', 'true')
    // 晕光（几股，按频带各自拉高）在最下层，上面一根清晰细线，再几颗往上飘的粒子
    glow.innerHTML = '<div class="voice-glow-in">' + '<i></i>'.repeat(VOICE_BAND_LAYOUT.length) + '</div>'
      + '<div class="voice-glow-line"><i></i></div>'
      + '<div class="voice-glow-dots"><i></i><i></i><i></i><i></i><i></i><i></i></div>'
    const plumes = Array.from(glow.firstElementChild!.children) as HTMLElement[]
    host.dataset.voiceRec = ''
    host.prepend(glow)
    requestAnimationFrame(() => glow.classList.add('on'))
    levelRef.current = 0
    bandsRef.current = []
    let raf = 0
    const shown = plumes.map(() => 0)
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const frame = (): void => {
      const level = levelRef.current, bands = bandsRef.current
      plumes.forEach((el, i) => {
        const target = level * (0.3 + 0.7 * (bands[VOICE_BAND_LAYOUT[i]] ?? 0))
        // 采音约 8 块 / 秒：涨得快、落得慢，一股股「冒出来再缓缓退下去」，没有台阶
        shown[i] += (target - shown[i]) * (target > shown[i] ? 0.3 : 0.07)
        el.style.transform = `scaleY(${(0.18 + shown[i] * 0.82).toFixed(3)})`
      })
      raf = requestAnimationFrame(frame)
    }
    if (still) plumes.forEach(el => { el.style.transform = 'scaleY(0.5)' })
    else raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      delete host.dataset.voiceRec
      glow.classList.remove('on')
      setTimeout(() => glow.remove(), 400)
    }
  }, [rec, inline])

  useEffect(() => {
    if (!initializing) { setSlowStart(false); return }
    const timer = setTimeout(() => setSlowStart(true), STARTING_BUBBLE_MS)
    return () => clearTimeout(timer)
  }, [initializing])

  const flash = (m: string): void => {
    setErr(m)
    setTimeout(() => setErr(null), 3500)
  }

  /** quiet = 从上一个输入框接过来的，不是用户点的：不抢焦点 */
  const start = async (quiet = false): Promise<void> => {
    if (starting.current || stopping.current || capRef.current) return
    if (!claimVoiceStopper(stopOwner)) { flash(tr('shell.voice.busyElsewhere')); return }
    starting.current = true; reportBusy(true); setInitializing(true)
    const token = run.begin()
    // Claimed before permissions; a second button cannot steal it.
    const valid = (): boolean => aliveRef.current && run.valid(token)
    if (editorRef && !quiet) { editorRef.current?.focus(); voiceRouter.focus(editorRef.current?.dataset.voiceTarget ?? '') }
    track('voice'); setErr(null); setIdleStopped(false); setSettingsOpen(false); forgetTidied()
    autoRef.current = !!latest.current.autoSend && !!editorRef && (getAutoSend() || wantsDesktopVoice(latest.current.handoffKey))
    let ownsMain = false
    try {
      const r = await window.api.stt.start(mode)
      ownsMain = r.ok
      if (!valid()) return
      if (!r.ok && r.needDownload) { askVoiceModel(startAgain); return }
      if (!r.ok) throw new Error(r.error ?? tr('shell.voice.startFailed'))
      const target = autoRef.current ? () => liveTarget : bindToEditor?()=>editorRef?.current?.dataset.voiceTarget??'':undefined
      const capture = new VoiceCapture(target, (level, bands) => { levelRef.current = level; bandsRef.current = bands; reportDesktopLevel(latest.current.handoffKey, level, bands) }); capRef.current = capture
      await capture.start()
      if (!valid()) return
      if (autoRef.current) { keepVoiceOnSend(stopOwner); auto.current!.start() }
      setRec(true)
      tidy.current!.begin(latest.current.context ?? {})
    } catch (error) {
      // 只显示原因本身：String(error) 会带上英文的「Error: 」前缀，中文界面里很突兀（2026-10-20 真机验收看到）
      if (valid()) flash(errorText(error))
      capRef.current?.stop(); capRef.current = null
    } finally {
      if (!valid() || !capRef.current) {
        capRef.current?.stop(); capRef.current = null
        // Unmount already stopped this admission; a late permission reply must not stop the next card's mic.
        if (ownsMain && aliveRef.current) await window.api.stt.stop().catch(() => ({text:''}))
        clearVoiceStopper(stopOwner); reportBusy(false)
      }
      starting.current = false; if (aliveRef.current) setInitializing(false)
    }
  }
  const startRef = useRef(start)
  startRef.current = start
  const startAgain = useRef(() => { void startRef.current() }).current

  const stop = (writeTail = true): Promise<void> => {
    if (!writeTail) { run.cancel(); document.dispatchEvent(new Event('voice:discard')) }
    if (stopping.current) return stopping.current
    if (starting.current) return window.api.stt.stop().then(() => {}, () => {}) // Cancel main's queued startup too; finally still owns local cleanup.
    if (!capRef.current && !rec) { clearVoiceStopper(stopOwner); return Promise.resolve() }
    const token = run.token
    auto.current?.stop()
    capRef.current?.stop(); capRef.current = null
    setRec(false)
    if (writeTail) setFinishing(true)
    else resetInterim()
    stopping.current = (async () => {
      try {
        const {text, segments} = await window.api.stt.stop()
        if (!writeTail || !aliveRef.current || !run.valid(token)) return
        if (segments?.length) segments.forEach(s => routeFinal(tidy.current!.say(s.text), s.targetId, s.segmentId, s.text))
        else if (text&&!bindToEditor) emitRef.current(text)
      } catch (error) { if (aliveRef.current) flash(errorText(error)) }
      finally { tidy.current!.end(); stopping.current = null; clearVoiceStopper(stopOwner); if (aliveRef.current) { setFinishing(false); resetInterim(); reportBusy(false) } }
    })()
    return stopping.current
  }
  stopRef.current = () => stop(false)
  // 「操作电脑」替用户开关这颗麦克风，并把听到的字转给屏幕顶上的小条（desktopVoice.ts）
  const finish = useRef<() => void>(() => {})
  finish.current = () => { void stop() }
  useEffect(() => handoffKey ? offerDesktopVoice(handoffKey, { start: () => void startRef.current(true), stop: () => finish.current() }) : undefined, [handoffKey])
  useEffect(() => { if (handoffKey) reportDesktopVoice(handoffKey, rec, rec ? interim : '') }, [handoffKey, rec, interim])
  idleStop.current = async () => { setIdleStopped(true); await stop() }
  // 说着说着换了一段对话（同一个输入框换了会话）：不把后面的话发进新的那段。刚发完引起的换会话不算
  const sentAt = useRef(0)
  if (defer || autoState.k === 'count') sentAt.current = Date.now()
  const conversation = useRef(ptyId)
  useEffect(() => {
    if (conversation.current === ptyId) return
    conversation.current = ptyId
    if (autoRef.current && capRef.current && Date.now() - sentAt.current > 30_000) void stop()
  }, [ptyId])

  // 渲染期只读 prevInterim，提交后再更新：严格模式下渲染跑两遍也算出同一个结果
  const interimParts = useMemo(() => splitInterim(prevInterim.current, interim), [interim])
  useEffect(() => { prevInterim.current = interim }, [interim])
  const previewEditor = (): { setVoicePreview: (text: string) => void } | null => {
    const el = editorRef?.current as (HTMLElement & { setVoicePreview?: (text: string) => void }) | null | undefined
    return el?.isConnected && typeof el.setVoicePreview === 'function' ? el as { setVoicePreview: (text: string) => void } : null
  }
  const inlinePreview = !!previewEditor()
  useEffect(() => {
    const el = previewEditor()
    if (!el) return
    el.setVoicePreview(rec || finishing ? interim : '')
  }, [interim, rec, finishing])
  useEffect(() => () => { previewEditor()?.setVoicePreview('') }, [])

  // 启动中 = 点了麦克风、还没开始录音（等系统麦克风权限 / 起识别线程 / 打开采集）
  const startingUp = initializing && !rec
  const onClick = (): void => {
    if (initializing) { void stop(false); return }
    if (rec) void stop()
    else void start()
  }

  const autoLine = idleStopped ? tr('shell.voice.auto.idle')
    : !rec || autoState.k === 'idle' ? null
      : autoState.k === 'count' ? tr('shell.voice.auto.count')
        : autoState.k === 'busy' ? tr('shell.voice.auto.busy')
          : tr(autoState.why === 'edited' ? 'shell.voice.auto.edited' : 'shell.voice.auto.blocked')

  const restoreButton = restorable && <button type="button" className="voice-restore" data-voice-restore data-tip={restorable.slice(0, 200)}
    onMouseDown={e => { e.preventDefault(); e.stopPropagation() }} onClick={restoreSaid}>{tr('shell.voice.tidy.restore')}</button>

  return (
    <div
      className={`voice-ctl${inline ? ' inline' : ''}`}
      // 以右下角为锚点整体缩放：位置与大小都跟随终端内容比例，缩放时不再「漂移/失配」。
      // inline 时不缩放：它此刻是输入框的一部分，得跟旁边的发送按钮一样大。
      style={
        inline || scale === 1
          ? undefined
          : { transform: `scale(${scale})`, transformOrigin: '100% 100%' }
      }
    >
      {startingUp && slowStart && (
        <div className="voice-interim voice-starting" role="status">
          {tr('shell.voice.starting')}
          <small>{tr('shell.voice.startingHint')}</small>
        </div>
      )}
      {/* 新长出来的字单独一段，key 带长度：每次新尾巴都重新挂载、重新播一遍模糊淡入 */}
      {rec && interim && !inlinePreview && <div className="voice-interim">{interimParts[0]}{interimParts[1] && <span key={interimParts[0].length + ':' + interim.length} className="voice-fresh">{interimParts[1]}</span>}</div>}
      {err && <div className="voice-err">{err}</div>}
      {autoLine && !err && <div className="voice-interim voice-auto" role="status" data-voice-auto={idleStopped ? 'idle' : autoState.k}>{autoLine}{restoreButton}</div>}
      {restoreButton && !autoLine && !err && !(rec && interim && !inlinePreview) && !startingUp && !held.length && !settingsOpen
        && <div className="voice-interim voice-auto" role="status" data-voice-tidied>{tr('shell.voice.tidy.done')}{restoreButton}</div>}
      {/* 「更多」是麦克风右下角的小圆点（2026-10-13 设计稿）：点击区域只有圆点自己，点麦克风本体的行为不受影响。
          类名 voice-settings-button 保留 —— 验收脚本按它找。 */}
      <span className="voice-mic-wrap">
        {held.length > 0 && <div className="voice-settings" role="status">
          <strong>{tr('shell.voice.heldTitle')}</strong>
          <small>{held.map(s => s.text).join('')}</small>
          <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => {
            const target = strictEditorTarget ? liveTarget : voiceRouter.current
            if (voiceRouter.deliver(target, held.map(s => s.text).join(''))) setHeld([])
            else flash(tr('shell.voice.needTarget'))
          }}>{tr('shell.voice.insert')}</button>
          <button type="button" onClick={() => setHeld([])}>{tr('shell.voice.discard')}</button>
        </div>}
        {settingsOpen && <PopExit><div className="voice-settings" role="group" aria-label={tr('shell.voice.settings')}>
          <div className="voice-set-field"><span className="voice-set-name"><label htmlFor={`voice-filter-${targetId}`}>{tr('shell.voice.filter')}</label>
            <HelpTip label={tr('shell.voice.filter')} text={tr(autoSend && autoOn ? 'shell.voice.auto.note' : 'shell.voice.note')} /></span><select id={`voice-filter-${targetId}`} aria-label={tr('shell.voice.filterMode')} value={mode} disabled={rec || initializing} onChange={e => {
            const next = e.target.value as 'standard' | 'strong' | 'basic'
            setMode(next); localStorage.setItem('voice-filter-mode', next)
          }}>
            <option value="standard">{tr('shell.voice.mode.standard')}</option>
            <option value="strong">{tr('shell.voice.mode.strong')}</option>
            <option value="basic">{tr('shell.voice.mode.basic')}</option>
          </select></div>
          {autoSend && <div className="voice-auto-set">
            <div className="voice-auto-row"><span className="voice-set-name"><label htmlFor={`voice-auto-${targetId}`}>{tr('shell.voice.auto.name')}</label>
              <HelpTip label={tr('shell.voice.auto.name')} text={tr('shell.voice.auto.hint')} /></span>
              <Switch size="sm" id={`voice-auto-${targetId}`} data-voice-auto-switch checked={autoOn} onChange={e => { setAutoOn(e.target.checked); setAutoSend(e.target.checked) }} /></div>
            <MotionDisclosure open={autoOn} id={`voice-auto-wait-${targetId}`}>
              <div className="voice-auto-wait"><span>{tr('shell.voice.auto.wait')}</span>
                <Segmented<AutoWait> label={tr('shell.voice.auto.wait')} value={autoWait} onPick={v => { setAutoWaitState(v); setAutoWait(v) }}
                  options={(['fast', 'normal', 'slow'] as const).map(v => ({ value: v, label: tr(`shell.voice.auto.${v}`) }))} /></div>
            </MotionDisclosure>
          </div>}
          <VoiceTidySettings />
          <button type="button" onClick={() => setSettingsOpen(false)}>{tr('shell.voice.collapse')}</button>
        </div></PopExit>}
        <button type="button"
          ref={btnRef}
          className={`voice-btn${rec ? ' rec' : ''}${startingUp ? ' init' : ''}`}
          aria-label={initializing ? tr('shell.voice.cancelInit') : rec ? tr('shell.voice.stop') : tr('shell.voice.start')}
          aria-busy={initializing || undefined}
          data-tip={startingUp ? tr('shell.voice.startingTip') : rec ? tr('shell.voice.stop') : tr('shell.voice.start')}
          onMouseDown={(e) => { e.preventDefault(); e.stopPropagation() }}
          onClick={onClick}
        >
          {/* 启动中图标换成转圈：按钮在终端里是圆的、在对话输入框里是圆角方块，转圈放在里面两种形状都对得上 */}
          {/* 转圈也装在麦克风那格里：按钮靠左排（计时 / 停止键常驻 DOM），不装进去就会贴到左边 */}
          <span className="voice-mic">{startingUp ? <span className="voice-spin" aria-hidden="true" /> : <MicIcon size={16} />}
            {rec && autoState.k === 'count' && <svg className="voice-count" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10.5" pathLength="1" style={{ animationDuration: `${autoState.ms}ms` }} /></svg>}</span>
          {/* 录音时麦克风原地展开成胶囊：计时 + 停止键（整颗按钮仍是一个点击区，点哪都是停止）。
              一直渲染、靠 .rec 展开收起，宽度才有过渡；不录音时 aria-hidden 且宽度为 0 */}
          {inline && <>
            <span className="voice-time" aria-hidden={!rec}>{fmtElapsed(elapsed)}</span>
            <span className="voice-stop" aria-hidden="true"><i /></span>
          </>}
        </button>
        {!rec && !initializing && <button type="button" className="voice-settings-button" aria-label={tr('shell.voice.settings')} aria-expanded={settingsOpen} onMouseDown={e => e.preventDefault()} onClick={() => setSettingsOpen(v => !v)}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="3" cy="8" r="1.5" /><circle cx="8" cy="8" r="1.5" /><circle cx="13" cy="8" r="1.5" /></svg>
        </button>}
      </span>
    </div>
  )
}
