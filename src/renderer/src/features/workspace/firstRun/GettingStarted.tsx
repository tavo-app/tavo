import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useStore } from '../../../store'
import { useLang, useT } from '../../../i18n.ts'
import { Popover } from '../../../ui/Popover'
import { XiaoeAvatar, type Mouth } from '../../../ui/mascot/XiaoeAvatar'
import { isSoundEnabled } from '../../notify/soundPrefs.ts'
import { bumpGuide, useGuide } from '../../agentChat/StarterChips'
import { useChatTitles } from '../../agentChat/chatTitles.ts'
import { CLI_SETUP_CHANGED } from '../../agentChat/cliSetupSignal'
import { probeCliAuth, setupEntries } from '../../agentChat/setupEntries'
import { armChecklist, closeChecklist, voiceChecklist } from '../../../../../shared/guideState'
import { checklistItems, type ChecklistItem, type V2View } from '../../../../../shared/firstRunV2'
import { createGuideVoice, type AudioLike } from './guideVoice.ts'
import { IDLE_FACTS_KEY, checklistHintKey, spaceLineKey, starterFactsKey, stickFacts, type StarterFacts } from './gettingStartedFacts.ts'
import { hasFirstSend } from '../../../store/pendingFirstSend.ts'
import { DUR_MED_MS } from '../../../ui/motion/durations'
import './gettingStarted.css'

export const DOCK_PX = 52
export const AV_PX = 42
export const FLY_MS = 900
export const FLY_FROM = 112
export const FLY_BOUNCE = 1.08
/** 飞行弧线：中途抬高多少、落地前回弹抬多高（demo land()） */
const FLY_ARC = 160
const FLY_LIFT = 10
export const DONE_EXIT_MS = 2600
/** 不活跃时（老用户 / 已关）的事实：什么都没有，入口不渲染 */
const IDLE_FACTS: StarterFacts = { sent: false, running: false, finished: false, more: false }

// 落地那一下交过来的首启面板位置：undefined = 没有要飞的；null = 落地了但拿不到面板位置（直接淡入）
let pendingFly: DOMRect | null | undefined
// 发过 / 跑完 / 第二个对话：一旦为真就留着（分屏宽窄两种侧栏、换视图时入口会换一个实例挂，粘性放模块里）
let sticky: StarterFacts | undefined

/** 首启 v2 落地之后：给这个人开一份「上手」清单（已经有的原样留着，关过的永不再开），记下首启面板的位置给入口飞入用 */
export function armGettingStarted(from: DOMRect | null): void {
  pendingFly = from
  bumpGuide(armChecklist)
}

const reduced = (): boolean => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** 头像从首启面板中心飞到入口。dock 里那颗头像量落点；减弱动效 / 量不到 → 直接 done（入口淡入）。返回取消函数 */
function flyIn(dock: HTMLElement | null, from: DOMRect | null, done: () => void): () => void {
  const av = dock?.querySelector<HTMLElement>('.xiaoe-av')
  if (!av || !from || !from.width || reduced() || typeof av.animate !== 'function') {
    done()
    return () => {}
  }
  const to = av.getBoundingClientRect()
  const dx = from.left + from.width / 2 - (to.left + to.width / 2)
  const dy = from.top + from.height / 2 - (to.top + to.height / 2)
  const k = FLY_FROM / (to.width || AV_PX)
  const ghost = av.cloneNode(true) as HTMLElement
  ghost.classList.add('gs-flyer')
  ghost.style.left = `${to.left}px`
  ghost.style.top = `${to.top}px`
  ghost.style.width = `${to.width}px`
  ghost.style.height = `${to.height}px`
  document.body.appendChild(ghost)
  const a = ghost.animate(
    [
      { transform: `translate(${dx}px, ${dy}px) scale(${k})` },
      { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - FLY_ARC}px) scale(${k * 0.8})`, offset: 0.45 },
      { transform: 'translate(0px, 0px) scale(1)', offset: 0.85 },
      { transform: `translate(0px, ${-FLY_LIFT}px) scale(${FLY_BOUNCE})`, offset: 0.93 },
      { transform: 'translate(0px, 0px) scale(1)' }
    ],
    { duration: FLY_MS, easing: 'cubic-bezier(.45,0,.3,1)', fill: 'forwards' }
  )
  let over = false
  const end = (): void => {
    if (over) return
    over = true
    ghost.remove()
    done()
  }
  a.onfinish = end
  a.oncancel = end
  return () => a.cancel()
}

/** 有没有一家已就绪的 AI：会话名单里装好、能对话的，各查一次登录 / 配置状态（同对话里「未配置」提醒的 setupEntries）。读不到当没有 */
async function anyAiReady(): Promise<boolean> {
  try {
    const clis = (await window.api.agentChat.listClis()).filter((c) => c.chatSupported && c.available)
    const probes = Object.fromEntries(await Promise.all(clis.map(async (c) => [c.id, await probeCliAuth(c, window.api)] as const)))
    return setupEntries(clis, probes, undefined).some((e) => e.state === 'ready')
  } catch {
    return false
  }
}

type TKey = Parameters<ReturnType<typeof useT>>[0]

export function GettingStarted({ placement, rail = false }: { placement: V2View; rail?: boolean }): JSX.Element | null {
  const tr = useT()
  const lang = useLang()
  const guide = useGuide()
  const checklist = guide?.checklist
  const live = !!checklist && !checklist.closed
  const titles = useChatTitles()
  const [leaving, setLeaving] = useState(false)
  // 只在清单活着（或正在播退场）时才从 store 算事实；没走 v2 的老用户 / 关过的人 selector 直接回常量（任务 8，Ruling 12 Minor 2）
  const active = !!checklist && (!checklist.closed || leaving)
  const factsKey = useStore((s) => starterFactsKey(active, s, titles))
  const facts = useMemo(() => factsKey === IDLE_FACTS_KEY ? IDLE_FACTS : (sticky = stickFacts(sticky, JSON.parse(factsKey) as StarterFacts)), [factsKey])

  const [probed, setProbed] = useState<boolean | undefined>(undefined)
  useEffect(() => {
    if (!live) return
    let on = true
    const run = (): void => { void anyAiReady().then((v) => { if (on) setProbed(v) }) }
    run()
    window.addEventListener(CLI_SETUP_CHANGED, run)
    return () => {
      on = false
      window.removeEventListener(CLI_SETUP_CHANGED, run)
    }
  }, [live])
  // 还没查回来：落地时建了对话 = 那时就有一家就绪（不先闪一行「连上一个 AI」）；派出过东西当然有
  const hasAI = facts.sent || (probed ?? !!facts.leafId)
  const items = checklistItems({ view: placement, hasAI, sent: facts.sent, running: facts.running, finished: facts.finished, more: facts.more })
  const n = items.filter((i) => i.done).length
  const allDone = n === items.length
  const next = items.find((i) => !i.done && !i.run)

  const [open, setOpen] = useState(false)
  const [arriving, setArriving] = useState(() => pendingFly !== undefined)
  const [mouth, setMouth] = useState<Mouth>('')
  const dockRef = useRef<HTMLButtonElement>(null)
  const shown = (live || leaving) && !!facts.starterId

  // 落地那一下：入口一出现就从首启面板飞过来（只飞一次；飞完入口才露面）
  useLayoutEffect(() => {
    if (!shown || pendingFly === undefined) return
    const from = pendingFly
    pendingFly = undefined
    setArriving(true)
    return flyIn(dockRef.current, from, () => setArriving(false))
  }, [shown])
  useEffect(() => { if (pendingFly === undefined && !shown) setArriving(false) }, [shown])

  // 全做完：停一会儿让他看见全勾上，再收起、退场、写 closed（之后永不再出）
  useEffect(() => {
    if (!allDone || !live || arriving) return
    const t = window.setTimeout(() => {
      setOpen(false)
      setLeaving(true)
      bumpGuide(closeChecklist)
    }, DONE_EXIT_MS)
    return () => window.clearTimeout(t)
  }, [allDone, live, arriving])
  useEffect(() => {
    if (!leaving) return
    // 退场过渡是 --dur-med：等它放完再卸载，毫秒数取同源常量（ui/motion/durations.ts，durations.test.ts 钉着两边一致）
    const t = window.setTimeout(() => setLeaving(false), DUR_MED_MS)
    return () => window.clearTimeout(t)
  }, [leaving])

  const voiceRef = useRef<ReturnType<typeof createGuideVoice> | null>(null)
  useEffect(() => () => voiceRef.current?.stop(), [])
  const voice = (): ReturnType<typeof createGuideVoice> => {
    voiceRef.current ??= createGuideVoice({
      makeAudio: (url) => new Audio(url) as unknown as AudioLike,
      soundEnabled: () => isSoundEnabled(),
      now: () => performance.now(),
      setMouth
    })
    return voiceRef.current
  }

  const toggle = (): void => {
    if (arriving || leaving) return
    const opening = !open
    setOpen((o) => !o)
    const g = guide
    // 第一次点开才说一句（说过写 voiced，之后点开不再说）
    if (opening && g && !g.checklist?.voiced) {
      bumpGuide(voiceChecklist)
      const line = spaceLineKey(facts.sent, !!facts.leafId && hasFirstSend(facts.leafId))
      void voice().say(line, lang, { text: tr(`settings.guide.v.${line}`) })
    }
  }

  if (!checklist || (checklist.closed && !leaving) || !shown) return null

  const attn = !allDone && !open
  const label: Record<ChecklistItem['k'], TKey> = {
    view: 'settings.guide.todo.view',
    connect: 'settings.guide.todo.connect',
    task: 'settings.guide.todo.task',
    wait: 'settings.guide.todo.wait',
    more: `settings.guide.todo.more.${placement}`
  }
  const subOf = (it: ChecklistItem): string => it.k === 'task' ? tr('settings.guide.todo.task.a') : it.k === 'wait' && it.run ? tr('settings.guide.todo.wait.run') : ''
  const count = `${n}/${items.length}`
  const title = tr('settings.guide.todo.title')

  return (
    <>
      <button
        ref={dockRef}
        type="button"
        className="gs-dock"
        data-v={placement}
        data-rail={rail ? '' : undefined}
        data-attn={attn ? '' : undefined}
        data-open={open ? '' : undefined}
        data-arriving={arriving ? '' : undefined}
        data-leaving={leaving ? '' : undefined}
        data-testid="gs-dock"
        aria-label={`${tr('settings.guide.dock')} · ${title} ${count}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-tip={rail ? `${title} ${count}` : undefined}
        style={{ '--gs-progress': n / items.length } as CSSProperties}
        onClick={toggle}
      >
        {!rail && (
          <svg className="gs-ring" viewBox="0 0 72 72" aria-hidden="true">
            <circle className="gs-ring-bg" cx="36" cy="36" r="33" />
            <circle className="gs-ring-fg" cx="36" cy="36" r="33" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - n / items.length} />
          </svg>
        )}
        <XiaoeAvatar crop="face" mouth={mouth} round className="gs-av" />
        {!rail && !allDone && <span className="gs-badge">{count}</span>}
      </button>
      <Popover
        anchor={dockRef}
        open={open}
        onClose={() => setOpen(false)}
        side={placement === 'split' ? 'top' : 'bottom'}
        keepOnWindowBlur
        className="gs-pop"
        ariaLabel={title}
        portalAttrs={{ 'data-testid': 'gs-pop', 'data-v': placement }}
      >
        <div className="gs-head" data-pop-item style={{ '--i': 0 } as CSSProperties}>
          <svg className="gs-mini" viewBox="0 0 22 22" aria-hidden="true">
            <circle className="gs-ring-bg" cx="11" cy="11" r="9" />
            <circle className="gs-ring-fg" cx="11" cy="11" r="9" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - n / items.length} />
          </svg>
          <span className="gs-title">
            {title}
            {allDone && <span className="gs-all">{tr('settings.guide.todo.done')}</span>}
          </span>
          <span className="gs-count">{count}</span>
        </div>
        {/* 提示跟念的那句同一个判据：派过「刚派的事在…里跑」，没派（先看看 / 跳过）「想做什么，随时在…里交给我」 */}
        <p className="gs-hint">{tr(checklistHintKey(placement, spaceLineKey(facts.sent, !!facts.leafId && hasFirstSend(facts.leafId))))}</p>
        <ul className="gs-list">
          {items.map((it, i) => {
            const sub = it.done ? '' : subOf(it)
            return (
              <li
                key={it.k}
                className="gs-item"
                data-k={it.k}
                data-done={it.done ? '' : undefined}
                data-run={it.run ? '' : undefined}
                data-next={it === next ? '' : undefined}
                data-pop-item
                style={{ '--i': i + 1 } as CSSProperties}
              >
                <span className="gs-box" aria-hidden="true" />
                <span className="gs-lbl">
                  {tr(label[it.k])}
                  {sub && <span className="gs-sub">{sub}</span>}
                  {it.k === 'connect' && !it.done && it === next && (
                    <span className="gs-act">
                      <button
                        type="button"
                        className="ui-btn ui-btn--sm"
                        data-todo="connect"
                        onClick={() => {
                          setOpen(false)
                          window.dispatchEvent(new CustomEvent('eas:open-settings', { detail: { tab: 'ai' } }))
                        }}
                      >
                        {tr('settings.guide.todo.connect.a')}
                      </button>
                    </span>
                  )}
                </span>
              </li>
            )
          })}
        </ul>
      </Popover>
    </>
  )
}
