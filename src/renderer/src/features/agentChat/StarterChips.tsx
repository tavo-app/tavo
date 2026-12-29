// 起手句：空对话里那一排胶囊按钮（首启 C 期任务 11；设计稿 4.4「起手句」）。
// 原来是助理专属的 `asst-starter`，提成共享件：助理空白时的三颗气泡（AssistantChatParts.AssistantEmpty）和
// 起步项目里的空对话（AgentChatView）用的是同一份组件、同一份样式（starterChips.css）。
//
// 这里只画按钮，**不发送任何东西**：点了做什么由调用方的 onClick 决定 —— 填进输入框的那种调用方 setText ＋ focusComposerEnd，
// 动作那种（「在手机上用」）调 openPhoneSettings。按钮上的字就是会填进去的字（调用方 label 与 setText 用同一个词条）。
//
// 另外放着 `eas.guide.v1` 在渲染层的读写（shared/guideState.ts 是纯函数）：
//   · noteLaunch：App 启动时调一次，firstRunFlow 已是 done 才记一次启动（落地那次启动 flow 还是 started、不记）；
//     一次运行只记一次（sessionStorage 打标记：整页重载 / 热重挂不重记）。
//   · bumpGuide：改一下、写回、通知同窗口里正在显示的空对话（useGuide）重读。
import { useSyncExternalStore } from 'react'
import { GUIDE_KEY, bumpLaunch, readGuide, type GuideState } from '../../../../shared/guideState'
import './starterChips.css'

export function StarterChips(p: { chips: readonly { label: string; icon?: React.ReactNode; onClick: () => void }[]; ariaLabel: string }): JSX.Element {
  return (
    <div className="starter-chips" role="group" aria-label={p.ariaLabel}>
      {p.chips.map((c) => (
        <button key={c.label} type="button" className="ui-btn starter-chip" onClick={c.onClick}>
          {c.icon}{c.label}
        </button>
      ))}
    </div>
  )
}

/** 「在手机上用」：打开设置 › 手机连接，不填进输入框 */
export function openPhoneSettings(): void {
  window.dispatchEvent(new CustomEvent('eas:open-settings', { detail: { tab: 'phone' } }))
}

const listeners = new Set<() => void>()
let cachedRaw: string | null | undefined
let cached: GuideState = { launches: 0, starterSent: 0 }

function readRaw(): string | null {
  try {
    return localStorage.getItem(GUIDE_KEY)
  } catch {
    return null
  }
}

function snapshot(): GuideState {
  const raw = readRaw()
  if (raw !== cachedRaw) {
    cachedRaw = raw
    cached = readGuide(raw)
  }
  return cached
}

/** 改一下 eas.guide.v1 并通知正在显示的空对话。**调用方先确认 firstRunFlow === 'done'**（老用户不读不写） */
export function bumpGuide(fn: (g: GuideState) => GuideState): void {
  try {
    localStorage.setItem(GUIDE_KEY, JSON.stringify(fn(readGuide(readRaw()))))
  } catch {
    return // 存不了就算了：最坏是起手句多出 / 少出几次
  }
  for (const f of listeners) f()
}

/** 这次启动记没记过（noteLaunch 跑完之前是 false）：之前不出起手句，免得第二次启动先闪一下番茄钟再换成「每天早上」 */
let launchNoted = false

/** 读 eas.guide.v1（同窗口改了会跟着变）；这次启动还没记完 → null */
export function useGuide(): GuideState | null {
  // 先落成变量再 return：check-hooks 按「return 之后的 hook」逐行扫，订阅回调里的 return 会被它算进来
  const guide = useSyncExternalStore(subscribeGuide, () => (launchNoted ? snapshot() : null))
  return guide
}

function subscribeGuide(f: () => void): () => void {
  listeners.add(f)
  return () => { listeners.delete(f) }
}

const LAUNCH_MARK = 'eas.guide.launchCounted'

/** 每次启动给 done 的人记一次（App 挂载时调；flow 读的是启动那一刻的偏好；读不到偏好传 undefined = 不记） */
export function noteLaunch(flow: string | undefined): void {
  const done = (): void => {
    launchNoted = true
    for (const f of listeners) f()
  }
  if (flow !== 'done') return done()
  try {
    if (sessionStorage.getItem(LAUNCH_MARK)) return done()
    sessionStorage.setItem(LAUNCH_MARK, '1')
  } catch {
    return done()
  }
  bumpGuide(bumpLaunch)
  done()
}
