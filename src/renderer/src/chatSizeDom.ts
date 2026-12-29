// 「对话字号」落到页面的那一层：读 / 存用户的选择，把倍率写成根节点上的 `--ac-fs`。
// 纯计算在 shared/chatSize.ts（有单测）；这里只碰 localStorage 与 DOM。
//
// 存的是「用户手动选的档」：'small' | 'medium' | 'large'；**没存 = 没手动选过**，这时按显示器宽度给起点
// （宽屏默认「大」，其余「中」）。选过一次就以选的为准，设置里「恢复默认」才回到没选过的状态。
//
// 只影响界面的偏好留在渲染层（同 themes.ts），不进主进程 prefs.json：
// 主进程那份只放「启动那一刻主进程就要知道」的开关（见 main/prefs.ts 文件头）。
//
// 用法：对话相关 CSS 里的字号一律写成 `calc(12px * var(--ac-fs))`（scripts/check-chat-font-scale.mjs 守着）。
// `--ac-fs` 在 styles/base.css 用 @property 注册了初值 1，所以这里没跑过也不会让字号失效。
import { AUTO_WIDE_DISPLAY_PX, chatScaleFor, isChatTier, resolveChatTier, type ChatTier } from '../../shared/chatSize.ts'

// 沿用 `eas-` 前缀；key 一旦发出去就别改名，改名会丢用户已选的档位
const STORAGE_KEY = 'eas-chat-size'

/** 读用户手动选的档；没选过、被改成乱值（含上一版未发布时留下的别的值）、localStorage 不可用，都当「没选过」。 */
export function loadChatTier(): ChatTier | null {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    return isChatTier(saved) ? saved : null
  } catch {
    return null
  }
}

/** 此刻实际生效的档（手动选的，或按显示器宽度给的起点）。设置页拿它标出当前选中的那张卡。 */
export function effectiveChatTier(saved: ChatTier | null): ChatTier {
  return resolveChatTier(saved, window.screen?.width)
}

let current: ChatTier | null = null
/** 上一次写进 --ac-fs 的倍率；NaN = 还没写过 */
let applied = NaN
/** 「没选过」时挂的监听的摘除函数；null = 没挂 */
let stopWatching: (() => void) | null = null

const listeners = new Set<() => void>()

/**
 * 订阅「实际生效的档变了」（手动选、恢复默认、没选过时显示器宽度跨过阈值）。
 * 设置页靠它让选中的那张卡跟着走 —— 用户开着设置把窗口拖到另一块屏上时，卡片不能还停在旧档。
 */
export function subscribeChatTier(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

/**
 * 换档的「前后钩子」：倍率写进页面**之前**调用 keeper，它可以记下现场并返回一个函数；倍率写完后用「新倍率 / 旧倍率」调用那个函数。
 * 对话列表靠它在换档时保住读到的位置（features/agentChat/readingAnchor.ts）—— 浏览器自带的滚动锚定在这种改外边距的布局里会失效。
 * 返回摘除函数，组件卸载时调用。
 */
type ScaleKeeper = () => ((ratio: number) => void) | undefined
const keepers = new Set<ScaleKeeper>()
export function onChatScaleChange(keeper: ScaleKeeper): () => void {
  keepers.add(keeper)
  return () => {
    keepers.delete(keeper)
  }
}

/** 按当前选择与显示器宽度算倍率，变了才写 DOM（resize 事件很密，别每次都动样式）。 */
function writeScale(): void {
  const scale = chatScaleFor(current, window.screen?.width)
  if (scale === applied) return
  const ratio = applied > 0 ? scale / applied : 1
  // 保位置是锦上添花：钩子出错不能挡住换档本身，所以各自 try/catch
  const afters: Array<(ratio: number) => void> = []
  for (const keep of keepers) {
    try {
      const after = keep()
      if (after) afters.push(after)
    } catch {
      /* 见上 */
    }
  }
  applied = scale
  // 档位与倍率一一对应，倍率没变档位就没变，所以标记也放在「变了才写」之后
  const root = document.documentElement
  root.dataset.chatTier = effectiveChatTier(current)
  root.style.setProperty('--ac-fs', String(scale))
  for (const after of afters) {
    try {
      after(ratio)
    } catch {
      /* 见上 */
    }
  }
  for (const cb of listeners) cb()
}

/**
 * 「显示器变了」的三个来源：
 *   · resize —— 窗口大小变（含换屏时系统顺带改窗口）
 *   · focus —— 窗口被拖到另一块分辨率不同的屏、大小没变时不会有 resize；回到窗口时补一次
 *   · `(min-device-width: …)` 媒体查询的 change —— 浏览器在显示器宽度跨过阈值时直接告诉我们
 * 三个都只是「重算一次」，重复触发无害（writeScale 值没变就不写 DOM）。
 */
function watchDisplay(): () => void {
  const mq = window.matchMedia?.(`(min-device-width: ${AUTO_WIDE_DISPLAY_PX}px)`)
  window.addEventListener('resize', writeScale)
  window.addEventListener('focus', writeScale)
  mq?.addEventListener?.('change', writeScale)
  return () => {
    window.removeEventListener('resize', writeScale)
    window.removeEventListener('focus', writeScale)
    mq?.removeEventListener?.('change', writeScale)
  }
}

/**
 * 应用一个选择：落盘、写 `--ac-fs`、挂 / 摘「显示器变了」的监听。
 * `null` = 恢复默认（没手动选过）：清掉存档，重新按显示器给起点。
 * **只有没选过时才挂监听** —— 手动选了就不受显示器影响，挂着是白占几个事件。
 */
export function applyChatTier(saved: ChatTier | null): void {
  current = saved
  try {
    if (saved) localStorage.setItem(STORAGE_KEY, saved)
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    /* 存不进去也不影响这一轮生效 */
  }
  // 留个标记给验收与排查：手动选的档（没选过 = auto）；实际生效的档在 data-chat-tier，倍率看 --ac-fs
  document.documentElement.dataset.chatSize = saved ?? 'auto'
  writeScale()
  if (!saved && !stopWatching) {
    stopWatching = watchDisplay()
  } else if (saved && stopWatching) {
    stopWatching()
    stopWatching = null
  }
}
