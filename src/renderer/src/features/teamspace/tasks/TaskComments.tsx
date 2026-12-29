// 2a 评论锚点与多方确认的界面件：可批注的文字（说明 / 交付摘要按行渲染 + 选区「批注这段」+ 行尾「批注这一行」）、
// 评论框里的锚点芯片、评论上方的引文行（含「已失效」）、评论底部的确认条（待确认 n/m · 已确认 · 还差 + 确认 / 撤回确认）。
// 口径全部来自 taskAnchorModel / taskDetailModel.anchorState / shared/roomTasks（isResolved / pendingOf）；这里只管显示与点击。
import { useEffect, useRef, useState } from 'react'
import { isTerminal, type Task, type TaskAnchor, type TaskEntry, type TaskMe } from '../../../../../shared/roomTasks.ts'
import { useLang, useT } from '../../../i18n.ts'
import { CloseIcon } from '../../../ui/Icons'
import { YouChip } from '../RoleChip.tsx'
import { anchorState, entryNo } from './taskDetailModel.ts'
import { confirmView, lineRanges, selEndU16, sepList, textAnchor, type AnchorPick, type SelEnd } from './taskAnchorModel.ts'
import { buildConfirmMsg, draftKey } from './taskFormModel.ts'
import { useTaskAction } from './taskOps.ts'
import { errorKey, formatWhen } from './tasksModel.ts'
import { firstLine } from './timelineModel.ts'
import { errorParams } from './taskOps.ts'

/** DOM 薄适配：选区端点 → SelEnd 描述（算术在 taskAnchorModel.selEndU16，node --test 覆盖）。
 *  端点在整块容器外（从下方引用 / 评论框松手、从上方开始拖）→ 用 Range.comparePoint 判断在前还是在后 */
function describeEnd(box: HTMLElement, node: Node, off: number, textLen: number): SelEnd | null {
  if (!box.contains(node)) {
    const r = document.createRange()
    r.selectNodeContents(box)
    return r.comparePoint(node, off) < 0 ? { kind: 'before' } : { kind: 'after', textLen }
  }
  const host = node.nodeType === 1 ? (node as Element) : node.parentElement
  if (!host) return null
  const spanOf = (line: Element | null): HTMLElement | null => line?.querySelector<HTMLElement>('[data-u16]') ?? null
  const pos = (s: HTMLElement): { lineStart: number; lineLen: number } => ({ lineStart: Number(s.dataset.u16), lineLen: Number(s.dataset.u16Len) })
  const span = host.closest<HTMLElement>('[data-u16]')
  if (span) {
    const r = document.createRange()
    r.setStart(span, 0)
    r.setEnd(node, off)
    return { kind: 'text', ...pos(span), inLine: r.toString().length }
  }
  if (node === box) {
    const lines = Array.from(box.children).filter((k) => k.matches('.tk-aline')).map(spanOf).filter((s): s is HTMLElement => !!s)
    return { kind: 'block', lines: lines.map((s) => { const p = pos(s); return { start: p.lineStart, len: p.lineLen } }), childIdx: off }
  }
  const line = host.closest('.tk-aline')
  const ls = spanOf(line)
  if (!line || !ls) return { kind: 'after', textLen } // 落在末尾「批注这段」那一行
  return node === line ? { kind: 'line', ...pos(ls), childIdx: off } : { kind: 'button', ...pos(ls) }
}

/** 说明 / 交付摘要：按行渲染（white-space: pre-wrap 照旧），能批注时行尾悬停出现「批注这一行」，选中一段后下方出现「批注这段」。
 *  hl = 要高亮的码点区间（跳转过来时）；只在锚点仍有效（ok）时才传 */
export function AnchorableText({ text, field, round, canAnchor, hl, onPick, className }: {
  text: string; field: 'brief' | 'delivery'; round?: number; canAnchor: boolean; hl: { start: number; end: number } | null
  onPick: (p: AnchorPick) => void; className: string
}): JSX.Element {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const [sel, setSel] = useState<AnchorPick | null>(null)
  const [tooLong, setTooLong] = useState(false)
  const lines = lineRanges(text)
  // 高亮区间按码点给，渲染按 UTF-16 切：先换算
  const cp = Array.from(text)
  const u16 = (c: number): number => cp.slice(0, c).join('').length
  const hs = hl ? u16(hl.start) : -1, he = hl ? u16(hl.end) : -1
  // 听 document 的 selectionchange（不是本块的 mouseup）：三击、反向拖、在引用列表 / 评论框里松手都读得到；
  // 选区不再碰到本块（点到外面、选别处）→ 清掉滞留的「批注这段」
  useEffect(() => {
    if (!canAnchor) return
    const clear = (): void => { setSel(null); setTooLong(false) }
    const read = (): void => {
      const box = ref.current
      const s = window.getSelection()
      if (!box || !s || s.rangeCount === 0 || s.isCollapsed || !s.anchorNode || !s.focusNode || !s.getRangeAt(0).intersectsNode(box)) { clear(); return }
      const ea = describeEnd(box, s.anchorNode, s.anchorOffset, text.length), eb = describeEnd(box, s.focusNode, s.focusOffset, text.length)
      const a = ea && selEndU16(ea), b = eb && selEndU16(eb)
      if (a === null || b === null) { clear(); return }
      const r = textAnchor(field, text, a, b, round)
      setTooLong(!r.ok && r.why === 'too-long')
      setSel(r.ok ? r.pick : null)
    }
    document.addEventListener('selectionchange', read)
    return () => { document.removeEventListener('selectionchange', read); clear() }
  }, [canAnchor, text, field, round])
  return (
    <div ref={ref} className={`tk-atext ${className}`} data-tk-atext={field}>
      {lines.map((ln, i) => {
        const a = Math.max(ln.start, hs), b = Math.min(ln.end, he)
        const body = hl && a < b
          ? <>{text.slice(ln.start, a)}<mark className="tk-hl" data-tk-hl>{text.slice(a, b)}</mark>{text.slice(b, ln.end)}</>
          : ln.text
        return (
          <div key={i} className="tk-aline" data-tk-line={i}>
            <span className="tk-aline-t" data-u16={ln.start} data-u16-len={ln.end - ln.start}>{ln.text === '' ? ' ' : body}</span>
            {canAnchor && ln.text.trim() !== '' && (
              <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost tk-aline-b" data-tk-anchor-line={i}
                onClick={() => { const r = textAnchor(field, text, ln.start, ln.end, round); if (r.ok) onPick(r.pick) }}>{t('teamTasks.anchor.line')}</button>
            )}
          </div>
        )
      })}
      {canAnchor && (sel || tooLong) && (
        <div className="tk-asel">
          {tooLong
            ? <span className="tk-hint" role="status" data-tk-anchor-too-long>{t('teamTasks.anchor.tooLong')}</span>
            : <button type="button" className="ui-btn ui-btn--sm" data-tk-anchor-sel onMouseDown={(e) => e.preventDefault()} onClick={() => { if (sel) { onPick(sel); setSel(null); window.getSelection()?.removeAllRanges() } }}>{t('teamTasks.anchor.sel')}</button>}
        </div>
      )}
    </div>
  )
}

/** 锚点说的是「什么」（芯片与引文行共用） */
function whatOf(t: ReturnType<typeof useT>, task: Pick<Task, 'entries'>, a: Exclude<TaskAnchor, { kind: 'whole' }> | Exclude<AnchorPick['wire'], { kind: 'whole' }>, quote: string): string {
  if (a.kind === 'text') return a.field === 'brief' ? t('teamTasks.anchor.what.brief', { quote }) : t('teamTasks.anchor.what.delivery', { n: a.round ?? 1, quote })
  if (a.target === 'entry') return t('teamTasks.anchor.what.entry', { n: entryNo(task, a.entry) })
  if (a.target === 'brief-ref') return t('teamTasks.anchor.what.briefRef', { n: a.index + 1 })
  return t('teamTasks.anchor.what.deliveryRef', { r: a.round ?? 1, n: a.index + 1 })
}

/** 评论框左下的锚点芯片：默认「整体」；有锚点时「针对：…  ×」 */
export function AnchorChip({ task, pick, onClear }: { task: Pick<Task, 'entries'>; pick: AnchorPick | null; onClear: () => void }): JSX.Element {
  const t = useT()
  if (!pick || pick.wire.kind === 'whole') return <span className="ui-chip tk-anchor-chip" data-tk-anchor-chip="whole">{t('teamTasks.anchor.whole')}</span>
  const label = t('teamTasks.anchor.chip', { what: whatOf(t, task, pick.wire, pick.quote) })
  return (
    <span className="ui-chip tk-anchor-chip" data-tk-anchor-chip={pick.wire.kind === 'text' ? pick.wire.field : pick.wire.target}>
      <span className="tk-anchor-q" title={label}>{label}</span>
      <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost tk-anchor-x" aria-label={t('teamTasks.anchor.clear')} data-tk-anchor-clear onClick={onClear}><CloseIcon size={12} /></button>
    </span>
  )
}

/** 评论上方的引文行：ok 可点击跳转；stale 标「已失效」保留引文（旧一轮交付可跳到那条交付）；gone 无引文；hidden 说明无权限 */
export function AnchorQuote({ task, e, onJump }: { task: Task; e: TaskEntry; onJump: (a: TaskAnchor, state: 'ok' | 'stale') => void }): JSX.Element | null {
  const t = useT()
  const a = e.anchor
  if (!a || a.kind === 'whole') return null
  const st = anchorState(task, a)
  if (st === 'gone') return <div className="tk-aq is-gone" data-tk-anchor-state="gone">{t('teamTasks.anchor.gone')}</div>
  if (st === 'hidden') return <div className="tk-aq is-hidden" data-tk-anchor-state="hidden">{t('teamTasks.anchor.hidden')}</div>
  const what = whatOf(t, task, a, a.kind === 'text' ? a.quote : '')
  const label = st === 'stale' ? t('teamTasks.anchor.stale', { what }) : t('teamTasks.anchor.on', { what })
  // 已失效的只有「旧一轮交付」能跳（时间线里那条 deliver 是原文，位置仍对）；其它已失效不可跳，免得指错位置
  const jumpable = st === 'ok' || (a.kind === 'text' ? a.field === 'delivery' : a.target === 'delivery-ref')
  return jumpable
    ? <button type="button" className={`tk-aq is-${st}`} data-tk-anchor-state={st} data-tk-anchor-jump title={label} onClick={() => onJump(a, st)}>{label}</button>
    : <div className={`tk-aq is-${st}`} data-tk-anchor-state={st} title={label}>{label}</div>
}

/** 评论底部的确认条。终态冻结：没确认齐的写「未解决（任务已结束）」、没有按钮。canAct = 在线 + 房主支持 2a */
export function ConfirmBar({ spaceId, task, e, me, canAct, nameOf, extra = null }: {
  spaceId: string; task: Task; e: TaskEntry; me: TaskMe; canAct: boolean; nameOf: (id: string) => string
  /** extra = 同一行里的另一个主操作（提问卡的「回复」）。「确认」恒为次级按钮：确认是第二档，批量在汇总条的确认列表里做（2026-11-03 fix2） */
  extra?: React.ReactNode
}): JSX.Element {
  const t = useT()
  const v = confirmView(task, e, me)
  const k = draftKey(spaceId, `confirm:${task.id}:${e.id}`)
  const act = useTaskAction(spaceId, k)
  const terminal = isTerminal(task.state)
  const names = (ids: string[]): JSX.Element[] => sepList(ids, t('teamTasks.sep')).map(({ item: id, after }) => (
    <span key={id} className="tk-cf-it">{id === me.id ? <YouChip /> : <span className="tk-cf-nm">{nameOf(id)}</span>}{after && <span className="tk-cf-sep">{after}</span>}</span>
  ))
  if (terminal && !v.resolved) return <div className="tk-cf is-frozen" data-tk-confirm="frozen">{t('teamTasks.cf.frozen')}</div>
  const go = (on: boolean): void => { void act.run((id) => buildConfirmMsg(task.id, e.id, on, id)) }
  return (
    <div className={`tk-cf${v.resolved ? ' is-done' : ''}`} data-tk-confirm={v.resolved ? 'done' : 'pending'} data-tk-confirm-n={v.n} data-tk-confirm-m={v.m}>
      {/* 附属条：左边计数 + 名单（放不下时名单在左栏里换行），右边按钮固定不换行 */}
      <span className="tk-cf-info">
        <span className="tk-cf-n">{v.resolved ? t('teamTasks.cf.resolved') : t('teamTasks.cf.pending', { n: v.n, m: v.m })}</span>
        {v.done.length > 0 && <span className="tk-cf-g" data-tk-confirm-done>{t('teamTasks.cf.done')}{names(v.done)}</span>}
        {v.left.length > 0 && <span className="tk-cf-g" data-tk-confirm-left>{t('teamTasks.cf.left')}{names(v.left)}</span>}
        {v.waived.length > 0 && <span className="tk-cf-g" data-tk-confirm-waived>{t('teamTasks.cf.waived')}{names(v.waived)}</span>}
      </span>
      {extra}
      {!terminal && v.canConfirm && <button type="button" className="ui-btn ui-btn--sm" disabled={!canAct || act.busy} data-tk-confirm-on onClick={() => go(true)}>{t('teamTasks.cf.on')}</button>}
      {!terminal && v.canUnconfirm && <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" disabled={!canAct || act.busy} data-tk-confirm-off onClick={() => go(false)}>{t('teamTasks.cf.off')}</button>}
      {act.error && <span className="tk-field-err" role="alert" data-tk-error={act.error}>{t(errorKey(act.error), errorParams(act.error))}</span>}
    </div>
  )
}

/** 已解决的评论折成一行淡显（附属层）：「作者 · 正文首行（省略）· 已解决 · k 人已确认 · 时间」（没有确认时间——全靠豁免——就不带「 · 时间」），
 *  点开看全文；展开后评论里有「收起」折回。读屏念「作者：首行，已解决 · …」 */
export function ResolvedLine({ task, e, who, onOpen }: { task: Task; e: TaskEntry; who: string; onOpen: () => void }): JSX.Element {
  const t = useT()
  const lang = useLang()
  const v = confirmView(task, e, { id: '', role: 'viewer' })
  const state = v.lastAt ? t('teamTasks.cf.folded', { k: v.done.length, when: formatWhen(v.lastAt, lang) }) : t('teamTasks.cf.foldedNoWhen', { k: v.done.length })
  const text = firstLine(e.text)
  return (
    <button type="button" className="tk-resolved" data-tk-resolved={e.id} aria-expanded={false} aria-label={t('teamTasks.cf.foldedLabel', { who, text, state })} title={text} onClick={onOpen}>
      <span className="tk-rl-who">{who}</span>
      <span className="tk-rl-x">{text}</span>
      <span className="tk-rl-m">{state}</span>
    </button>
  )
}
