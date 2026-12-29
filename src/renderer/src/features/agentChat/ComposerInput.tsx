import { acceptsAssistKey, historyStep, type HistoryCursor } from './composerAssist'
import { isNewlineKey } from './sendKey'
import { isolateHistory } from '@codemirror/commands'
import { flushSync } from 'react-dom'
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { Compartment, EditorSelection, EditorState, Prec, StateEffect, StateField, Transaction } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType, placeholder, type DecorationSet } from '@codemirror/view'
import { minimalSetup } from 'codemirror'
import { SENT_ECHO_MS, sentEchoRest } from '../../../../shared/sentEcho.ts'
import { referenceLabel, referenceRanges, type ComposerReference } from './composerReferences'
import { sourcesIn, writeToEvent } from './chipClipboard.ts'
import { referenceIconKind } from './referenceIconKind'
import { baseName, isPathKind } from './mentionRowModel.ts'
import { brandLogoSvgFor } from '../canvas/pluginLogos'
import { semanticIconSvg } from '../../ui/SemanticIcons'
import { useReferenceHover } from './ReferencePreview'
import { t as tNow, useT } from '../../i18n.ts'
import { splitInterim } from '../voice/voicePill'

/** The composer boundary remains plain text plus text offsets, never rendered labels/HTML. */
export type ComposerInputElement = HTMLDivElement & Pick<HTMLTextAreaElement, 'value' | 'selectionStart' | 'selectionEnd' | 'setSelectionRange'> & { insertVoiceText(text: string): void; setVoicePreview(text: string): void }

/** 把键盘焦点放进输入框、光标置末尾（插件 ui/message 注入后聚焦过去用）。没挂载就抛，由登记表兜成 false。 */
export function focusComposerEnd(el: ComposerInputElement | null): void {
  if (!el) throw new Error('composer not mounted')
  el.focus()
  const end = el.value.length
  el.setSelectionRange(end, end)
}
interface Props {
  value: string
  onChange: (text: string) => void
  references: readonly ComposerReference[]
  className: string
  placeholder?: string
  suggestion?: string
  history?: readonly string[]
  assistScope?: string
  disabled?: boolean
  autoFocus?: boolean
  rows?: number
  onFocus?: () => void
  onBlur?: () => void
  onClick?: () => void
  onSelect?: () => void
  onKeyUp?: () => void
  onKeyDown?: (event: KeyboardEvent) => void
  onPaste?: (event: ClipboardEvent) => void
  /** 复制 / 剪切芯片时，文件引用的相对路径是相对哪个目录的（chipClipboard.ts）；不给 = 这个输入框复制不带源数据 */
  copyCwd?: string
  /** ↑ / ↓ 召回了第几条历史（null = 回到自己的草稿）；text = 此刻输入框里的字；items = 这一轮翻历史的快照（按下第一个 ↑ 时的那份，中途来新消息也不变） */
  onRecall?: (index: number | null, text: string, items: readonly string[]) => void
  'aria-expanded'?: boolean
  'aria-controls'?: string
  'aria-activedescendant'?: string
  'aria-autocomplete'?: 'list'
}
class ReferenceWidget extends WidgetType {
  constructor(readonly reference: ComposerReference) { super() }
  eq(other: ReferenceWidget): boolean { return JSON.stringify(this.reference) === JSON.stringify(other.reference) }
  toDOM(): HTMLElement {
    const r = this.reference, chip = document.createElement('span')
    chip.className = 'ac-reference-chip'
    chip.dataset.kind = r.kind; chip.dataset.referenceId = r.id
    chip.setAttribute('aria-label', tNow('chat.input.refAria', { kind: referenceLabel(r.kind), label: r.label }))
    chip.tabIndex = 0
    // 文件 / 文件夹 / 图片：芯片上只写文件名，完整路径放悬停（2026-11-19，与 @ 菜单同一条规则，mentionRowModel.ts）
    const short = isPathKind(r.kind) ? baseName(r.label) : r.label
    if (r.path) chip.title = r.path
    else if (short !== r.label) chip.title = r.label
    const icon = document.createElement('span'), label = document.createElement('span')
    // 图标和左侧文件树同款（2026-11-12）：按文件类型走 referenceIconKind；CodeMirror 这里是纯 DOM，用 semanticIconSvg 取同一份图形
    // 插件 / 应用：有自己的 logo 就画 logo（自家彩色底板 / 第三方官方标，都是内置的可信 SVG 串），没有才退回通用图标（2026-11-19）
    const logo = r.kind === 'plugin' || r.kind === 'app' ? (r.pluginName ? brandLogoSvgFor(r.pluginName) : null) ?? brandLogoSvgFor(r.label) : null
    icon.className = 'ac-reference-glyph'; icon.setAttribute('aria-hidden', 'true')
    if (logo) { icon.dataset.logo = ''; icon.innerHTML = logo }
    else icon.innerHTML = semanticIconSvg(referenceIconKind(r.kind, r.path ?? r.imagePath ?? r.label), 12)
    label.className = 'ac-reference-label'; label.textContent = short
    chip.append(icon, label)
    return chip
  }
  ignoreEvent(): boolean { return false }
}
const refreshReferences = StateEffect.define<void>()

const voicePreviewEffect = StateEffect.define<string>()
class VoicePreviewWidget extends WidgetType {
  constructor(readonly kept: string, readonly fresh: string) { super() }
  eq(other: VoicePreviewWidget): boolean { return other.kept === this.kept && other.fresh === this.fresh }
  toDOM(): HTMLElement {
    const ghost = document.createElement('span')
    ghost.className = 'voice-ghost'
    ghost.setAttribute('aria-hidden', 'true')
    ghost.append(this.kept)
    if (this.fresh) { const tail = document.createElement('span'); tail.className = 'voice-fresh'; tail.textContent = this.fresh; ghost.append(tail) }
    return ghost
  }
  ignoreEvent(): boolean { return true }
}
const voicePreviewField = StateField.define<{ text: string; deco: DecorationSet }>({
  create: () => ({ text: '', deco: Decoration.none }),
  update(prev, tr) {
    let text = prev.text, kept = text, fresh = ''
    for (const e of tr.effects) if (e.is(voicePreviewEffect)) { [kept, fresh] = splitInterim(text, e.value); text = e.value }
    if (!text) return { text: '', deco: Decoration.none }
    if (text === prev.text && !tr.docChanged && !tr.selection) return prev
    const at = tr.state.selection.main.head
    return { text, deco: Decoration.set([Decoration.widget({ widget: new VoicePreviewWidget(kept, fresh), side: -1 }).range(at)]) }
  },
  provide: f => EditorView.decorations.from(f, v => v.deco)
})

export function firstLineCrowded(view: EditorView): boolean {
  if (!view.state.doc.length) return false
  const box = view.contentDOM.getBoundingClientRect()
  if (box.width <= 0) return false
  const end = view.moveToLineBoundary(EditorSelection.cursor(0), true).head
  const c = view.coordsAtPos(end, -1)
  return !!c && c.right - box.left > box.width * 0.5
}

/** 组字 / 听写还没收尾就改内容，系统会把它那份再写一遍：先失焦让它收尾，再聚回来 */
function endSystemInput(view: EditorView): void {
  if (!view.composing || !view.hasFocus) return
  view.contentDOM.blur()
  view.focus()
}

export const ComposerInput = forwardRef<ComposerInputElement, Props>(function ComposerInput(props, ref) {
  const [crowded, setCrowded] = useState(false)
  const t = useT()
  const host = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView>()
  const editable = useRef(new Compartment())
  const editing = useRef(new Compartment())
  const hint = useRef(new Compartment())
  const recall = useRef<HistoryCursor | null>(null)
  const navigating = useRef(false)
  const latest = useRef(props); latest.current = props
  const hover = useReferenceHover()
  const hoverRef = useRef(hover); hoverRef.current = hover
  const syncing = useRef(false)
  /** 刚被外面清空（发出去）的那句：系统听写可能再写回来一次，见 shared/sentEcho.ts */
  const echo = useRef<{ text: string; until: number } | null>(null)
  const hintExtension = (): ReturnType<typeof placeholder> => placeholder(() => {
    const span = document.createElement('span')
    const suggestion = latest.current.suggestion
    if (!suggestion || latest.current.disabled || latest.current['aria-expanded']) { span.textContent = latest.current.placeholder ?? ''; return span }
    span.className = 'ac-composer-ghost'
    const copy = document.createElement('span'), key = document.createElement('kbd')
    copy.textContent = suggestion; key.textContent = t('chat.input.tabComplete')
    span.append(copy, key)
    return span
  })
  useLayoutEffect(() => { recall.current = null }, [props.assistScope])
  useLayoutEffect(() => {
    const build = (view: EditorView): DecorationSet => Decoration.set(referenceRanges(view.state.doc.toString(), latest.current.references).map(r => Decoration.replace({ widget: new ReferenceWidget(r.reference) }).range(r.from, r.to)), true)
    const widgets = ViewPlugin.fromClass(class {
      decorations: DecorationSet
      constructor(view: EditorView) { this.decorations = build(view) }
      update(update: import('@codemirror/view').ViewUpdate): void {
        if (update.docChanged || update.transactions.some(t => t.effects.some(e => e.is(refreshReferences)))) this.decorations = build(update.view)
      }
    }, { decorations: v => v.decorations, provide: plugin => EditorView.atomicRanges.of(view => view.plugin(plugin)?.decorations ?? Decoration.none) })
    const showReference = (target: EventTarget | null): void => {
      const chip = target instanceof HTMLElement ? target.closest<HTMLElement>('[data-reference-id]') : null
      const reference = latest.current.references.find(r => r.id === chip?.dataset.referenceId)
      if (chip && reference) hoverRef.current.show(reference, chip)
    }
    const copySelection = (event: ClipboardEvent): boolean => {
      const { copyCwd, references } = latest.current
      const { from, to } = view.state.selection.main
      if (copyCwd === undefined || from === to || !event.clipboardData) return false
      const sources = sourcesIn(view.state.sliceDoc(from, to), references, copyCwd)
      if (!sources.length) return false
      writeToEvent(event.clipboardData, { text: view.state.sliceDoc(from, to), sources })
      event.preventDefault()
      return true
    }
    const view = new EditorView({ parent: host.current!, state: EditorState.create({ doc: props.value, extensions: [
      editing.current.of(minimalSetup), EditorView.lineWrapping, widgets, voicePreviewField, hint.current.of(hintExtension()),
      editable.current.of([EditorState.readOnly.of(!!props.disabled), EditorView.editable.of(!props.disabled)]),
      EditorView.theme({ '&.cm-focused': { outline: 'none' }, '.cm-scroller': { fontFamily: 'inherit', overflow: 'auto', maxHeight: '160px' }, '.cm-content': { fontFamily: 'inherit' }, '.cm-line': { padding: '0' }, '.cm-placeholder': { color: 'var(--fg-dim)' } }),
      Prec.highest(EditorView.domEventHandlers({
        keydown(event) {
          if (event.target instanceof HTMLElement && event.target.closest('[data-reference-id]')) {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); showReference(event.target); return true }  // ime-allow: 焦点在引用徽标（非输入区）上的键盘激活
          }
          flushSync(() => latest.current.onKeyDown?.(event))
          if (event.defaultPrevented) return true
          // Ctrl / Shift / Alt + Enter = 换行（裸 Enter 由调用方当发送处理，见 sendKey.ts）。
          // 自己插，不靠默认行为：mac 上 Ctrl+Enter 默认什么都不做，Mod-Enter 在 CodeMirror 里是「插空行」
          if (isNewlineKey({ key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey, isComposing: event.isComposing || view.composing, keyCode: event.keyCode }) && !view.state.readOnly) {
            event.preventDefault()
            view.dispatch(view.state.replaceSelection('\n'), { scrollIntoView: true, userEvent: 'input.type' })
            return true
          }
          const text = view.state.doc.toString(), selection = view.state.selection.main
          if (!acceptsAssistKey({key:event.key,keyCode:event.keyCode,isComposing:event.isComposing || view.composing,ctrlKey:event.ctrlKey,altKey:event.altKey,metaKey:event.metaKey,shiftKey:event.shiftKey,text,from:selection.from,to:selection.to,menuOpen:latest.current['aria-expanded'],disabled:view.state.readOnly})) return false
          const suggestion = latest.current.suggestion
          const step = event.key === 'Tab'
            ? (!text && suggestion ? {text:suggestion,state:null} : null)
            : historyStep(recall.current,event.key,text,latest.current.history ?? [])
          if (!step) return false
          event.preventDefault(); event.stopPropagation()
          navigating.current = true
          try {
            view.dispatch({changes:{from:0,to:view.state.doc.length,insert:step.text},selection:{anchor:step.text.length},scrollIntoView:true,annotations:[Transaction.userEvent.of('input.complete'),isolateHistory.of('full')]})
            recall.current = step.state
          } finally { navigating.current = false }
          // 排在「把文字交回 React」那个微任务之后：调用方看到的已经是召回后的文字
          if (event.key !== 'Tab') queueMicrotask(() => latest.current.onRecall?.(step.state ? step.state.index : null, step.text, step.state?.items ?? []))
          return true
        },
        paste(event) { latest.current.onPaste?.(event); return event.defaultPrevented },
        // 选区里有芯片：纯文本照旧，另带一个编号，粘到别的对话能把图片 / 文件 / 长文本一起还原（chipClipboard.ts）；没有芯片走默认行为
        copy(event) { return copySelection(event) },
        cut(event) {
          if (view.state.readOnly || !copySelection(event)) return false
          view.dispatch(view.state.replaceSelection(''), { scrollIntoView: true, userEvent: 'delete.cut' })
          return true
        },
        focus() { latest.current.onFocus?.() }, blur() { recall.current = null; latest.current.onBlur?.(); hoverRef.current.close() },
        click() { recall.current = null; latest.current.onClick?.() }, keyup() { latest.current.onKeyUp?.() },
        mouseover(event) { showReference(event.target) }, mouseout() { hoverRef.current.close() },
        focusin(event) { showReference(event.target) }
      })),
      EditorView.updateListener.of(update => {
        // 文字变了 / 窗口宽度变了（换行位置跟着变）都要重量
        if (update.docChanged || update.geometryChanged || update.viewportChanged) setCrowded(firstLineCrowded(update.view))
        if (!navigating.current && (update.docChanged || update.selectionSet)) recall.current = null
        if (update.docChanged && !update.transactions.filter(t => t.docChanged).every(t => t.isUserEvent('input.voice'))) {
          update.view.contentDOM.dispatchEvent(new Event('voice:document-edit', {bubbles:true}))
        }
        if (update.docChanged && !syncing.current) {
          const value = update.state.doc.toString()
          const sent = echo.current; echo.current = null
          const rest = sent && Date.now() < sent.until && !update.startState.doc.length ? sentEchoRest(value, sent.text) : null
          if (rest !== null) {
            // 听写可能还在继续：先让它收尾，再去掉已经发出去的那句；接着说的留下
            queueMicrotask(() => {
              const v = update.view
              if (viewRef.current !== v || v.state.doc.toString() !== value) return
              endSystemInput(v)
              v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: rest }, selection: { anchor: rest.length }, annotations: Transaction.addToHistory.of(false) })
            })
            return
          }
          // Commit controlled React state before the next key event, but outside
          // CodeMirror's update (React layout effects may dispatch back to it).
          queueMicrotask(() => {
            if (viewRef.current === update.view && update.view.state.doc.toString() === value) flushSync(() => latest.current.onChange(value))
          })
        }
        if (update.selectionSet) latest.current.onSelect?.()
      })
    ] }) })
    viewRef.current = view
    const input = view.contentDOM as ComposerInputElement
    input.classList.add(props.className)
    input.dataset.composerInput = 'true'
    // A small textarea-compatible adapter keeps focus/caret ownership at the existing callers.
    Object.defineProperties(input, {
      insertVoiceText: { configurable: true, value: (text: string) => {
        if (view.state.readOnly) return
        const {from, to} = view.state.selection.main
        view.dispatch({changes:{from,to,insert:text},selection:{anchor:from+text.length},effects:voicePreviewEffect.of(''),annotations:[Transaction.userEvent.of('input.voice'),isolateHistory.of('full')]})
      } },
      setVoicePreview: { configurable: true, value: (text: string) => {
        if (view.state.field(voicePreviewField).text !== text) view.dispatch({ effects: voicePreviewEffect.of(text) })
      } },
      value: { configurable: true, get: () => view.state.doc.toString(), set: (value: string) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value }, selection: { anchor: value.length }, annotations: Transaction.userEvent.of('input') }) },
      selectionStart: { configurable: true, get: () => view.state.selection.main.from },
      selectionEnd: { configurable: true, get: () => view.state.selection.main.to },
      setSelectionRange: { configurable: true, value: (start: number, end: number) => view.dispatch({ selection: { anchor: Math.max(0, Math.min(start, view.state.doc.length)), head: Math.max(0, Math.min(end, view.state.doc.length)) }, scrollIntoView: true }) }
    })
    if (props.autoFocus) view.focus()
    return () => { view.destroy(); viewRef.current = undefined }
  }, [])
  useImperativeHandle(ref, () => viewRef.current!.contentDOM as ComposerInputElement, [])
  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view) return
    syncing.current = true
    try {
      if (props.value !== view.state.doc.toString()) {
        // Submission/local actions clear the document externally. Do not let undo
        // resurrect references whose attachment payload has already been consumed.
        // Normal user deletion already matches props.value, so its history survives.
        if (!props.value) {
          const gone = view.state.doc.toString()
          endSystemInput(view)
          echo.current = { text: gone, until: Date.now() + SENT_ECHO_MS }
          view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '' }, effects: editing.current.reconfigure([]), annotations: Transaction.addToHistory.of(false) })
          view.dispatch({ effects: editing.current.reconfigure(minimalSetup) })
        }
        else view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: props.value }, selection: { anchor: Math.min(view.state.selection.main.head, props.value.length) }, annotations: Transaction.userEvent.of('input.complete') })
      }
      view.dispatch({ effects: [refreshReferences.of(), hint.current.reconfigure(hintExtension()), editable.current.reconfigure([EditorState.readOnly.of(!!props.disabled), EditorView.editable.of(!props.disabled)])] })
      for (const name of ['aria-expanded', 'aria-controls', 'aria-activedescendant', 'aria-autocomplete'] as const) {
        const value = props[name]
        if (value === undefined) view.contentDOM.removeAttribute(name)
        else view.contentDOM.setAttribute(name, String(value))
      }
      view.contentDOM.contentEditable = String(!props.disabled)
      view.contentDOM.setAttribute('aria-disabled', String(!!props.disabled))
      view.contentDOM.setAttribute('aria-description', !props.value && props.suggestion ? t('chat.input.suggestionAria', { text: props.suggestion }) : props.history?.length ? t('chat.input.historyAria') : '')
    } finally { syncing.current = false }
  }, [t, props.value, props.references, props.disabled, props.placeholder, props.suggestion, !!props.history?.length, props['aria-expanded'], props['aria-controls'], props['aria-activedescendant']])
  return <div className="ac-rich-input" ref={host} onKeyDownCapture={event => {
    // Let the browser confirm IME text without running the editor's Enter keymap.
    if (event.nativeEvent.isComposing || event.keyCode === 229) event.stopPropagation()
  }}>{hover.preview}{!!props.history?.length && <div className={`ac-composer-recall-hint${props.className === 'ac-input' ? ' startup' : ''}${crowded ? ' crowded' : ''}`} data-tip={t('chat.input.historyTip')}>{t('chat.input.historyHint')} <span>{t('chat.input.historyBack')}</span></div>}</div>
})
