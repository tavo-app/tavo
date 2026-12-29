import { flushSync } from 'react-dom'
// DOM offsets and maxlength count UTF-16 code units, not code points.
const splitsPair = (s: string, at: number): boolean => {
  const left = s.charCodeAt(at - 1), right = s.charCodeAt(at)
  return left >= 0xd800 && left <= 0xdbff && right >= 0xdc00 && right <= 0xdfff
}
// Shared selection splice; never guess an invalid position by appending to the end.
export function spliceVoice(value: string, start: number, end: number, text: string, maxLength?: number): {value: string; caret: number} | null {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > value.length) return null
  if (maxLength !== undefined) {
    if (!Number.isSafeInteger(maxLength) || maxLength < 0 || splitsPair(value, start) || splitsPair(value, end)) return null
    let take = Math.min(text.length, maxLength - (value.length - (end - start)))
    if (splitsPair(text, take)) take--
    if (take <= 0) return null // Nothing fits: don't erase the selection or its suffix.
    text = text.slice(0, take)
  }
  return { value: value.slice(0, start) + text + value.slice(end), caret: start + text.length }
}

type VoiceEditor = HTMLElement & {
  value: string
  insertVoiceText?: (text: string) => void
  selectionStart: number | null
  selectionEnd: number | null
  setSelectionRange(start: number, end: number): void
}

type NativeEdit = {before: string; after: string; start: number; end: number; caret: number}
let discardRevision = 0
if (typeof document !== 'undefined') document.addEventListener('voice:discard', () => { discardRevision++ })
const histories = new WeakMap<VoiceEditor, {past: NativeEdit[]; future: NativeEdit[]; revision: number; set: (value:string)=>void}>()
function rememberVoice(el: VoiceEditor, edit: NativeEdit, setValue: (value:string)=>void): void {
  let history = histories.get(el)
  if (!history) {
    history = {past:[],future:[],revision:discardRevision,set:setValue}; histories.set(el,history)
    // Native typing owns its own undo stack, even if it returns to identical text.
    const invalidate = (): void => {
      const h = histories.get(el)!
      h.past = []; h.future = []
    }
    el.addEventListener('input', invalidate)
    el.addEventListener('keydown', event => {
      if (histories.get(el)!.revision !== discardRevision) { invalidate(); histories.get(el)!.revision = discardRevision }
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      const key = event.key.toLowerCase(), redo = (key === 'z' && event.shiftKey) || key === 'y'
      if (key !== 'z' && key !== 'y') return
      const h = histories.get(el)!, source = redo ? h.future : h.past, item = source.at(-1)
      if (!item || el.value !== (redo ? item.before : item.after)) return
      event.preventDefault(); event.stopPropagation(); source.pop()
      ;(redo ? h.past : h.future).push(item)
      flushSync(() => h.set(redo ? item.after : item.before))
      el.setSelectionRange(redo ? item.caret : item.start, redo ? item.caret : item.end)
      el.dispatchEvent(new Event('voice:document-edit', {bubbles:true}))
    })
  }
  if (history.revision !== discardRevision) { history.past = []; history.future = []; history.revision = discardRevision }
  history.set = setValue; history.past.push(edit); history.future = []
  if (history.past.length > 20) history.past.shift()
}

/** Use the editor's selection API (also supported by ComposerInput), not DOM text mutation. */
export function insertVoiceAtSelection(el: VoiceEditor | null, text: string, setValue: (value: string) => void, maxLength?: number): boolean {
  if (!el?.isConnected || el.hasAttribute('readonly') || el.hasAttribute('disabled') || el.getAttribute('type') === 'password') return false
  if (el.insertVoiceText && maxLength === undefined) { el.insertVoiceText(text); return true }
  const start = el.selectionStart ?? -1
  const result = spliceVoice(el.value, start, el.selectionEnd ?? -1, text, maxLength)
  if (!result) return false
  if (el.insertVoiceText) { el.insertVoiceText(result.value.slice(start, result.caret)); return true }
  rememberVoice(el, {before:el.value,after:result.value,start:el.selectionStart!,end:el.selectionEnd!,caret:result.caret}, setValue)
  flushSync(() => setValue(result.value))
  // Multiple finals in one stop response must see the previous insertion immediately.
  if (el.value === result.value) el.setSelectionRange(result.caret, result.caret)
  requestAnimationFrame(() => {
    if (!el.isConnected || el.value !== result.value) return
    // Do not steal focus from a different editor while the framework is rendering.
    const active = document.activeElement
    if (active && active !== document.body && active !== el && !el.contains(active)) return
    el.focus()
    el.setSelectionRange(result.caret, result.caret)
  })
  return true
}

/** 接在前文后面要不要补空格：英文句子之间要，中文不要 */
export const spokenAfter = (before: string, text: string): string => /[A-Za-z0-9.,!?;:]$/.test(before) && /^[A-Za-z0-9]/.test(text) ? ' ' + text : text
