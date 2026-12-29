// src/renderer/src/ui/inlineEdit.ts
// 行内编辑（重命名输入框）的状态机。纯函数、只 import 同目录的 imeEnter.ts，node --test 直接跑。
//
// 只管三件事：确认 · 取消 · 失焦。按键归谁（是不是输入法在处理）是 imeEnter.ts 的事，这里只消费它。
// 2026-10-11 真机实测（docs/verification/ime-rename-20261011/，Electron 42，Input.imeSetComposition）：
//  · 组字中失焦（blur() / 点别的输入框 / 点按钮）：同一毫秒内依次 compositionend(拼音) → change(拼音) → blur，值就是拼音；
//  · 组字中的 Esc：keydown Escape 带 isComposing（keyCode 27 或 229）；
//  · 上屏后再失焦：compositionend 比 blur 早得多。
// 所以：失焦时若 compositionend 紧贴在 blur 前面，是这次失焦把组字强行结束了——丢弃组字内容，用组字前已确认的值。
//
// 「紧贴」有两个判据，满足一个就算：
//  · 同一个任务：hook 在 compositionend 时排一个 setTimeout(0) 发 taskEnd；blur 到达时 taskEnd 还没来，就是同一个任务里。
//    这条不依赖时间戳——真实应用里 compositionend 与 focusout 之间还会跑 change 监听、blur 监听、微任务，
//    任何同步重活都可能把间隔拉过几毫秒（评审 #15）；
//  · 时间戳相差 ≤4ms：辅助，吸收取整。
// **只丢「拉丁字母形态」的组字内容**（评审 #4）：拼音 / 注音这类还没转成文字的原始输入才是垃圾；
// 韩文（最后一个音节还在组字）、日文假名、Rime 直接显示中文的组字内容，强制结束时保留 Chromium 给的值，
// 丢了就是用户少打了字，比现状更糟。
// 窗口失活（⌘Tab 等）时：组字还活着（blur 到达时还在组字，或者组字被这次失焦强行结束了）就保持编辑态，回来还能接着打；
// 被强行结束的拉丁字母拼音在保持编辑态的同时把输入框里的值改回组字前（'restore' 效果，不提交）。
// 没在组字的，仍按普通失焦提交——提交是现状，不提交再加上「卸载不提交」会让没组字的编辑在窗口回来之前被卸载时静默丢掉（评审 #8）。
// 注意：blur 到达时 `composing` 多半已经是 false（真机：失焦会让 Chromium 先发 compositionend 再发 blur），
// 所以「组字还活着」要连同「刚被强行结束」一起算，只看 `composing` 会让这条规则永远不触发。

import { isCommitEnter, isImeComposing, type EnterKeyLike } from './imeEnter.ts'

/** 站点怎么处理「普通失焦」：commit = 失焦即提交（现状）；cancel = 失焦取消（改磁盘名的两处用这个） */
export type BlurPolicy = 'commit' | 'cancel'

export interface EditState {
  /** 已经提交或取消过：后面的一切事件都无效（显式提交 + 幂等，回车与随后的失焦不会提交两次） */
  readonly done: boolean
  /** 正在组字（compositionstart 到 compositionend 之间） */
  readonly composing: boolean
  readonly valueBeforeComposition: string | null
  /** settled=false：compositionend 所在的那个任务还没结束（taskEnd 还没到） */
  readonly lastCompositionEnd: { readonly at: number; readonly data: string; readonly settled: boolean } | null
}

export const INITIAL_EDIT: EditState = { done: false, composing: false, valueBeforeComposition: null, lastCompositionEnd: null }

/** 辅助判据：compositionend 与 blur 的时间戳相差不超过它。阈值只为吸收时间戳取整，别放大 */
export const FORCED_END_WINDOW_MS = 4

/** 还没转成文字的原始输入（拼音 / 注音的拉丁字母）：只由 ASCII 字母、撇号、空格构成 */
export const RAW_LATIN_COMPOSITION = /^[A-Za-z' ]+$/

export type EditEvent =
  | ({ type: 'keydown'; value: string } & EnterKeyLike)
  | { type: 'compositionstart'; value: string }
  | { type: 'compositionend'; at: number; data: string }
  /** hook 在 compositionend 时 setTimeout(0) 发出：之后到达的 blur 不再算「同一个任务」 */
  | { type: 'taskEnd' }
  /** `at` 用 event.timeStamp（与 compositionend 同一个时间基准）；windowFocused 用 document.hasFocus() */
  | { type: 'blur'; at: number; value: string; windowFocused: boolean; policy: BlurPolicy }
  | { type: 'unmount' }

export type EditEffect =
  | { kind: 'none' }
  | { kind: 'commit'; value: string; preventDefault: boolean }
  | { kind: 'cancel'; preventDefault: boolean }
  /** 窗口失活时拉丁拼音被强行结束：保持编辑态，只把输入框里的值改回组字前（不提交、不取消） */
  | { kind: 'restore'; value: string }

export interface EditStep {
  state: EditState
  effect: EditEffect
}

const NONE: EditEffect = { kind: 'none' }
const finished = (s: EditState): EditState => ({ ...s, done: true })

export function step(state: EditState, ev: EditEvent): EditStep {
  if (state.done) return { state, effect: NONE }
  switch (ev.type) {
    case 'keydown':
      // 组字中的回车 / Esc 都归输入法：两个条件都不满足，落到最后的 none
      if (isCommitEnter(ev)) return { state: finished(state), effect: { kind: 'commit', value: ev.value, preventDefault: true } }
      if (ev.key === 'Escape' && !isImeComposing(ev)) return { state: finished(state), effect: { kind: 'cancel', preventDefault: true } }
      return { state, effect: NONE }
    case 'compositionstart':
      return { state: { ...state, composing: true, valueBeforeComposition: ev.value, lastCompositionEnd: null }, effect: NONE }
    case 'compositionend':
      return { state: { ...state, composing: false, lastCompositionEnd: { at: ev.at, data: ev.data, settled: false } }, effect: NONE }
    case 'taskEnd':
      return state.lastCompositionEnd && !state.lastCompositionEnd.settled
        ? { state: { ...state, lastCompositionEnd: { ...state.lastCompositionEnd, settled: true } }, effect: NONE }
        : { state, effect: NONE }
    case 'blur': {
      const end = state.lastCompositionEnd
      const sameTask = end !== null && !end.settled
      const closeInTime = end !== null && ev.at >= end.at && ev.at - end.at <= FORCED_END_WINDOW_MS
      const forcedEnd = (sameTask || closeInTime) && end !== null
      const rawPinyin = forcedEnd && end !== null && RAW_LATIN_COMPOSITION.test(end.data) && state.valueBeforeComposition !== null
      if (!ev.windowFocused) {
        // 窗口失活：拉丁拼音被强行结束 → 保持编辑态并把值改回组字前；其他情形下组字还活着 / 站点是「失焦取消」→ 保持编辑态；
        // 否则照普通失焦提交（不丢字，是现状）
        if (rawPinyin) return { state, effect: { kind: 'restore', value: state.valueBeforeComposition as string } }
        if (state.composing || forcedEnd || ev.policy === 'cancel') return { state, effect: NONE }
      }
      if (ev.policy === 'cancel') return { state: finished(state), effect: { kind: 'cancel', preventDefault: false } }
      const value = rawPinyin ? (state.valueBeforeComposition as string) : ev.value
      return { state: finished(state), effect: { kind: 'commit', value, preventDefault: false } }
    }
    case 'unmount':
      return { state: finished(state), effect: NONE }
  }
}
