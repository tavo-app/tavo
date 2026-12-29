// 专注模式：别的软件被后台进程（AI 命令、脚本）拉到前台、抢走你正在用的 Eas-Term 时，自动把它还回来。
//
// 做不到的：macOS 不允许 app 禁止别的 app 激活。能做的是「被抢走就立刻抢回」，并且**只抢回「不是你本人干的」**：
//   · 你自己切走（Cmd+Tab、点 Dock、点别的窗口、触控板手势、Spotlight）一律放行，永远不拦你。
//   · 判据只有两条，都是「用户有没有在碰输入设备」：系统空闲 ≥ 1 秒（没人碰键盘鼠标，那就一定是程序）；
//     或者你正在我们窗口里打字（最近 800ms 有非修饰键的按键、指针还停在我们窗口上）而前台却变成了别人（字会打进别的软件，最该拦）。
//   · 刚按过修饰键（Cmd / Ctrl / Alt）= 你在切换，放行。
//   · 系统界面（Spotlight、通知中心、密码弹窗、输入法候选框、截图工具）放行 —— 它们是你叫出来的。
//   · 一分钟内已经抢回过 5 次就暂停（防止和某个反复抢前台的程序打拉锯，反而卡死界面），并提示一次。
// 判定是纯函数（本文件下半），副作用（取前台应用、激活、通知）在 focusGuardRuntime 里注入，便于测试。

export interface FocusFacts {
  ownPid: number
  frontPid: number
  frontBundleId: string | null
  /** 系统空闲整秒数（powerMonitor.getSystemIdleTime：键盘 / 鼠标 / 触控板任何输入都会归零） */
  idleSec: number
  /** 我们窗口里最近一次「非修饰键」按下距今毫秒；没有 = null */
  typedMsAgo: number | null
  /** 我们窗口里最近一次修饰键（Cmd / Ctrl / Alt）按下距今毫秒；没有 = null */
  modifierMsAgo: number | null
  /** 鼠标指针此刻是否还在我们自己的某扇窗口范围内。你打完字立刻点别的窗口 / Dock 时指针已经在外面，据此区分「你切走」和「程序抢走」 */
  cursorInsideOwn: boolean
  /** 最近一分钟内已经抢回的时间戳（毫秒） */
  restoredAt: readonly number[]
  now: number
}

export type FocusVerdict =
  | { act: true; reason: 'idle' | 'typing' }
  | { act: false; reason: 'own' | 'system-ui' | 'user-switch' | 'user-input' | 'rate-limited' }

/** 这些是你自己叫出来的系统界面，不该被抢回（前缀匹配 bundle id） */
const SYSTEM_UI = [
  'com.apple.Spotlight', 'com.apple.systemuiserver', 'com.apple.notificationcenterui', 'com.apple.SecurityAgent',
  'com.apple.loginwindow', 'com.apple.dock', 'com.apple.controlcenter', 'com.apple.screencaptureui',
  'com.apple.universalaccessd', 'com.apple.coreservices.uiagent', 'com.apple.accessibility.', 'com.apple.inputmethod.',
  'com.apple.TextInputMenuAgent', 'com.apple.PressAndHold', 'com.apple.CharacterPaletteIM', 'com.apple.ScreenSaver'
]
export const isSystemUi = (bundleId: string | null): boolean => !!bundleId && SYSTEM_UI.some((p) => bundleId.startsWith(p))

export const RESTORE_LIMIT = 5
export const RESTORE_WINDOW_MS = 60_000
const TYPING_MS = 800
const MODIFIER_MS = 1500

export function decideFocusRestore(f: FocusFacts): FocusVerdict {
  if (f.frontPid === f.ownPid) return { act: false, reason: 'own' }
  if (isSystemUi(f.frontBundleId)) return { act: false, reason: 'system-ui' }
  if (f.restoredAt.filter((t) => f.now - t < RESTORE_WINDOW_MS).length >= RESTORE_LIMIT) return { act: false, reason: 'rate-limited' }
  if (f.modifierMsAgo !== null && f.modifierMsAgo < MODIFIER_MS) return { act: false, reason: 'user-switch' }
  if (f.idleSec >= 1) return { act: true, reason: 'idle' }
  // 空闲 <1 秒：有人在碰输入设备。只有「正在我们窗口里打字、指针也还停在我们窗口上」才认定是程序抢的 ——
  // 指针已经跑到我们窗口外面，更像是你打完字刚点了别处（点别的窗口 / Dock），放行
  if (f.typedMsAgo !== null && f.typedMsAgo < TYPING_MS && f.cursorInsideOwn) return { act: true, reason: 'typing' }
  return { act: false, reason: 'user-input' }
}

/** 窗口里的一次按键归类：修饰键 / 带修饰键的组合 = 在切换或发命令；其余 = 在打字 */
export function classifyKey(input: { type: string; key: string; meta?: boolean; control?: boolean; alt?: boolean }): 'modifier' | 'typing' | null {
  if (input.type !== 'keyDown') return null
  if (input.meta || input.control || input.alt || ['Meta', 'Control', 'Alt', 'OS'].includes(input.key)) return 'modifier'
  if (['Shift', 'CapsLock', 'Fn'].includes(input.key)) return null
  return 'typing'
}
