// 助理团子的「隐藏 / 唤出」状态（2026-10-29）：右键团子 → 隐藏到右上角头像菜单；头像菜单 →「开启助手」让它回来。
// 记在本机 localStorage（下次启动还是隐藏 / 显示的样子），三个地方共用：团子本体、头像菜单、第一次隐藏时的高亮提示。
// 纯逻辑，不依赖 React（hook 只是 useSyncExternalStore 的一层皮），单测在 dangoVisibility.test.ts。
import { useSyncExternalStore } from 'react'

export const DANGO_HIDDEN_KEY = 'eas.assistantDango.hidden'
export const DANGO_HINT_SEEN_KEY = 'eas.assistantDango.hintSeen'
const EVENT = 'eas:dango-visibility'
/** 第一次隐藏后的高亮提示最长停留（用户没点也会自己收，不一直亮着） */
export const DANGO_HINT_MS = 14000

const store = (): Storage | null => { try { return globalThis.localStorage ?? null } catch { return null } }
const read = (key: string): boolean => { try { return store()?.getItem(key) === '1' } catch { return false } }
const write = (key: string, on: boolean): void => { try { if (on) store()?.setItem(key, '1'); else store()?.removeItem(key) } catch { /* 存不下就只在本次有效 */ } }
const emit = (): void => { try { globalThis.window?.dispatchEvent(new Event(EVENT)) } catch { /* 无 window（单测） */ } }

let hidden = read(DANGO_HIDDEN_KEY)
let hintActive = false
/** 下一次出现要播「从头像飞出来」的出场动画（只在用户点「开启助手」时置位；启动时记着的显示态不播） */
let revealPending = false
let hintTimer: ReturnType<typeof setTimeout> | undefined

export const isDangoHidden = (): boolean => hidden
export const isDangoHintActive = (): boolean => hintActive

export function setDangoHidden(next: boolean, opts: { reveal?: boolean } = {}): void {
  if (hidden === next) return
  hidden = next
  write(DANGO_HIDDEN_KEY, next)
  revealPending = !next && opts.reveal === true
  emit()
}

/** 取走「要播出场动画」的标记（取一次就清，别的重渲染不会重播） */
export function takeDangoReveal(): boolean {
  const r = revealPending
  revealPending = false
  return r
}

/** 第一次隐藏时才点亮高亮提示（告诉用户下次怎么唤出）；之后再隐藏不再打扰。返回是否点亮了 */
export function startDangoHintIfFirst(): boolean {
  if (read(DANGO_HINT_SEEN_KEY)) return false
  write(DANGO_HINT_SEEN_KEY, true)
  hintActive = true
  clearTimeout(hintTimer)
  hintTimer = setTimeout(dismissDangoHint, DANGO_HINT_MS)
  emit()
  return true
}

export function dismissDangoHint(): void {
  if (!hintActive) return
  hintActive = false
  clearTimeout(hintTimer)
  emit()
}

const subscribe = (cb: () => void): (() => void) => {
  globalThis.window?.addEventListener(EVENT, cb)
  return () => globalThis.window?.removeEventListener(EVENT, cb)
}
export const useDangoHidden = (): boolean => useSyncExternalStore(subscribe, isDangoHidden)
export const useDangoHint = (): boolean => useSyncExternalStore(subscribe, isDangoHintActive)

/** 测试用：重置模块内状态并重新读存储 */
export function __resetDangoVisibilityForTest(): void {
  clearTimeout(hintTimer)
  hidden = read(DANGO_HIDDEN_KEY)
  hintActive = false
  revealPending = false
}
