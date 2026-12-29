// 灵动岛语音气泡的录音：岛是独立的精简页面，开不了麦克风，也没有听写接口，所以在主窗口这边录，字和响度报给主进程转给岛
// （2026-12-21，流程见 main/island/islandDrop.ts）。和 VoiceButton 走同一套采音、听写、「同一时刻只有一处在录」的登记。
import { VoiceCapture } from './voiceCapture'
import { claimVoiceStopper, clearVoiceStopper } from './voiceControl'
import { VoiceRun } from './voiceRun'
import { VoiceTakes } from './voiceText.ts'
import { VoiceTidy } from './voiceTidy.ts'
import { t as tr } from '../../i18n.ts'
import type { VoiceModelState } from '../../../../shared/voiceModel.ts'
import type { DropVoice } from '../../../../shared/islandDrop.ts'

/** 说完之后静这么久就自己停：人可能去看别的了，麦克风不该一直开着 */
const QUIET_MS = 6000
/** 还没开口时多等一会儿 */
const FIRST_WORD_MS = 12_000

/** 下模型并等到有结果（下好 / 没下成 / 被取消）。进度条由主窗口的 VoiceModelNotice 画，同一份下载 */
function fetchModels(): Promise<VoiceModelState> {
  return new Promise((resolve, reject) => {
    const settle = (s: VoiceModelState): void => { if (s.phase !== 'downloading') { off(); resolve(s) } }
    const off = window.api.stt.onModelState(settle)
    window.api.stt.modelDownload().then(settle, (e) => { off(); reject(e) })
  })
}

export function installIslandVoice(): () => void {
  const run = new VoiceRun()
  let capture: VoiceCapture | null = null
  let takes = new VoiceTakes()
  const tidy = new VoiceTidy()
  /** 现在说的话归哪个落点（岛页面给光标位置编的号） */
  let spot = 0
  let phase: DropVoice['phase'] = 'idle'
  let level = 0
  let bands: number[] = []
  let quiet = 0
  let offs: (() => void)[] = []
  let finishing: Promise<void> | null = null
  /** 上一次启动还没走完（在等授权 / 下载）：它收拾干净之前不开第二次 */
  let opening: Promise<void> | null = null

  const say = (error?: string): void => window.api.island.voiceState({ phase, takes: takes.list(), level, bands, ...(error ? { error } : {}) })
  const go = (next: DropVoice['phase'], error?: string): void => { phase = next; if (next !== 'recording') { level = 0; bands = [] } say(error) }
  const heard = (ms: number): void => { window.clearTimeout(quiet); quiet = window.setTimeout(() => void stop(), ms) }
  const release = (): void => {
    window.clearTimeout(quiet)
    capture?.stop(); capture = null; tidy.end()
    offs.forEach((f) => f()); offs = []
  }

  /** 听写结果是给哪个落点的；不是这次录音的返回 null */
  let spotOf: (to: string | undefined) => number | null = () => null

  const start = async (): Promise<void> => {
    await finishing
    await opening
    if (phase !== 'idle' && phase !== 'error') return
    opening = open().finally(() => { opening = null })
  }

  const open = async (): Promise<void> => {
    takes = new VoiceTakes(); tidy.begin({})
    if (!claimVoiceStopper(stop)) { go('error', tr('shell.voice.busyElsewhere')); return }
    const token = run.begin()
    const live = (): boolean => run.valid(token)
    const owned = 'island:' + crypto.randomUUID() + ':'
    spotOf = (to) => (to?.startsWith(owned) ? Number(to.slice(owned.length)) : null)
    let owner = false
    let cap: VoiceCapture | null = null
    go('starting')
    try {
      const saved = localStorage.getItem('voice-filter-mode')
      const mode = saved === 'strong' || saved === 'basic' ? saved : 'standard'
      let r = await window.api.stt.start(mode)
      owner = r.ok
      if (live() && !r.ok && r.needDownload) {
        go('downloading')
        const got = await fetchModels()
        if (!live()) return
        // 主窗口右下角那张卡上点了「取消」：当没开过
        if (got.phase === 'missing') { run.cancel(); clearVoiceStopper(stop); go('idle'); return }
        if (got.phase !== 'ready') throw new Error(tr(`shell.voice.model.err.${got.error ?? 'network'}`, { status: got.status ?? '' }))
        go('starting')
        r = await window.api.stt.start(mode)
        owner = r.ok
      }
      if (!live()) return
      if (!r.ok) throw new Error(r.error ?? tr('shell.voice.startFailed'))
      offs = [
        window.api.stt.onError((m) => { if (!live()) return; run.cancel(); release(); clearVoiceStopper(stop); go('error', m) }),
        window.api.stt.onPartial((p, to) => { const at = spotOf(to); if (at === null) return; if (p) heard(QUIET_MS); takes.partial(at, p); say() }),
        window.api.stt.onFinal((f, to, segment) => { const at = spotOf(to); if (at === null) return; takes.final(at, f && tidy.say(f), segment, f); heard(QUIET_MS); say() })
      ]
      cap = new VoiceCapture(() => owned + spot, (l, b) => { level = l; bands = b; if (phase === 'recording') say() })
      capture = cap
      await cap.start()
      if (!live()) return
      go('recording')
      heard(FIRST_WORD_MS)
    } catch (e) {
      if (!live()) return
      run.cancel(); release()
      if (owner) await window.api.stt.stop().catch(() => {})
      owner = false
      clearVoiceStopper(stop)
      go('error', e instanceof Error ? e.message : String(e))
    } finally {
      // 启动途中被叫停：这时候才拿到的麦克风 / 听写会话要还回去
      if (phase !== 'recording' && !live()) {
        cap?.stop()
        if (owner) await window.api.stt.stop().catch(() => {})
      }
    }
  }

  /** 停：把说到一半的那句定下来再报 idle（发送在等它）。启动途中停 = 取消启动 */
  const stop = (): Promise<void> => {
    if (finishing) return finishing
    if (phase === 'idle' || phase === 'error') return Promise.resolve()
    const recording = phase === 'recording'
    window.clearTimeout(quiet)
    capture?.stop(); capture = null
    if (!recording) {
      run.cancel(); release(); clearVoiceStopper(stop)
      go('idle')
      return window.api.stt.stop().then(() => {}, () => {}) // 主进程里排着的启动也一起取消
    }
    go('finishing')
    finishing = (async () => {
      try {
        const r = await window.api.stt.stop()
        for (const s of r.segments ?? []) { const at = spotOf(s.targetId); if (at !== null) takes.final(at, s.text && tidy.say(s.text), s.segmentId, s.text) }
      } catch { /* 停不下来也要把麦克风和登记放掉；已经定下来的字还在 */ }
      finally {
        run.cancel(); release(); clearVoiceStopper(stop)
        takes.end(); finishing = null
        go('idle')
      }
    })()
    return finishing
  }

  const off = window.api.island.onVoice((on, at) => {
    if (!on) { void stop(); return }
    spot = at
    // 已经在录：只换落点（听写那边会就地断句）。人刚点了新位置、可能在手改，多等一会儿
    if (phase === 'recording') heard(FIRST_WORD_MS)
    else void start()
  })
  // 主窗口重载：麦克风跟着页面没了，告诉岛别再显示「在听」
  const gone = (): void => { if (phase !== 'idle') { release(); phase = 'idle'; say() } }
  window.addEventListener('pagehide', gone)
  return () => { off(); window.removeEventListener('pagehide', gone); void stop() }
}
