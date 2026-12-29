import { useEffect, useId, useRef, useState } from 'react'
import {
  BOX_IDS,
  type AssetBoxes,
  type AssetItem,
  type AssetProblem,
  type AssetRef,
  type BoxId
} from '../../../../shared/assetTransfer.ts'
import { assetCategory, replyTime, shelfSections, type AssetFilter } from '../../../../shared/conversationShelf.ts'
import { EyeIcon, MoveInIcon } from '../../ui/Icons'
import { useT } from '../../i18n'
import { FolderOpenIcon, ChevronDownIcon, ChevronRightIcon } from '../../ui/Icons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure.tsx'
import { SwapText } from '../../ui/motion/SwapText'
import { useStore } from '../../store'
import { KIND_ICON } from './outputKindIcon'
import {
  canvasLanding,
  placeConversationAsset,
  stillHere,
  type CanvasLanding,
  type ShelfContext
} from '../canvas/placeConversationAsset'
import { beginAssetTransfer, type DropEffects, type DropTarget } from './assetTransferGesture'
import './assetTransfer.css'

type Target = CanvasLanding | { kind: 'box'; box: BoxId }
type Message =
  | AssetProblem
  | `open-${AssetProblem}`
  | 'ready'
  | 'cancel'
  | 'added'
  | 'sameBox'
  | 'placed'
  | 'located'
  | 'overBox'
  | 'overCanvas'
  | 'placedBehind'
  | 'locatedBehind'
/** What the shelf's opener (Task 6B: a resolve failure, 「在画布打开」in the full-screen dialog) writes into this status row */
export type AssetNote = Message
/**
 * The status after a manual hand-off into this Frame. `behind`: a chat is maximized, the node is in the Frame behind it
 * (keepMaximized). Reused + behind has its own sentence (6A review M3): nothing new was placed, it was already there.
 */
export const placedNote = (reused: boolean, behind: boolean): AssetNote =>
  behind ? (reused ? 'locatedBehind' : 'placedBehind') : reused ? 'located' : 'placed'
/** An open that failed (Task 6B: a row's full-screen open; a preview page) says so in its own words — never the placement
 *  sentences («Nothing was placed», «Cannot place here…»; final fix B2, review M-2) */
export const openFailNote = (r: AssetProblem): AssetNote => `open-${r}`
/** The open-failure sentence of a reason. `scope` also covers a file the guard refuses (protected, or outside the project's
 *  roots: the main process does not tell them apart). An open never reports `full`; it would read as unavailable */
export const openFailKey = (r: AssetProblem) =>
  ('chat.shelf.openFail.' + (r === 'full' ? 'unavailable' : r)) as 'chat.shelf.openFail.missing'
type Origin = 'chat' | BoxId
const empty = (): AssetBoxes => ({ review: [], reference: [] })
const pause = (n: number) => new Promise<void>((r) => window.setTimeout(r, n))
async function landingElement(
  find: () => HTMLElement | null,
  alive: () => boolean,
  waitForLayout = false
): Promise<HTMLElement | null> {
  let last = '',
    same = 0
  const start = performance.now()
  while (alive() && performance.now() - start < 900) {
    await pause(16)
    const e = find(),
      r = e?.getBoundingClientRect()
    if (r && r.width > 0 && r.height > 0) {
      const key = [r.x, r.y, r.width, r.height].map(Math.round).join('/')
      same = key === last ? same + 1 : 0
      last = key
      if (!waitForLayout || (same >= 3 && performance.now() - start > 200)) return e
    }
  }
  return alive() ? find() : null
}
function Glyph({ item, cache }: { item: AssetItem; cache: Map<string, string | null> }): JSX.Element {
  const Icon = KIND_ICON[item.kind],
    ref = item.ref,
    root = useRef<HTMLSpanElement>(null),
    key = JSON.stringify([ref?.receipt, ref?.seq, ref?.expectedFile])
  const [ready, set] = useState<{ key: string; src: string | null } | null>(null)
  useEffect(() => {
    const el = root.current
    if (!el || item.kind !== 'image' || !ref) return
    if (cache.has(key)) {
      set({ key, src: cache.get(key) ?? null })
      return
    }
    let live = true
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return
      io.disconnect()
      void window.api.assetShelf
        .thumbnail(ref.projectId, ref)
        .then((src) => {
          if (!live) return
          if (cache.size >= 48) cache.delete(cache.keys().next().value!)
          cache.set(key, src)
          set({ key, src })
        })
        .catch(() => {})
    })
    io.observe(el)
    return () => {
      live = false
      io.disconnect()
    }
  }, [item.kind, key, cache])
  const src = ready?.key === key ? ready.src : null
  return (
    <span className="asset-shelf-glyph" ref={root} data-asset-visual>
      {src ? <img src={src} alt="" draggable={false} /> : <Icon size={20} />}
    </span>
  )
}
// Two variants (Task 6A, 2026-11-30; the user: 「内容列表现在高度太少展现的内容太少了，待验收和参考素材的区域我希望取消」,
// Q3 = only in the shelf). 'popover' (default) is the chat's bottom「项目资产盒」exactly as before: the two project boxes,
// the source picker, the placement bar. 'shelf' is the conversation shelf's asset page: this chat's receipts only — no
// boxes (not even fetched; their data, IPC and main-process storage stay), a click opens the row (onOpen — full screen since
// Task 6B, with `say` to write this status row), the row ends in preview + place-in-this-Frame buttons, and the status line
// is one permanent row. `refresh` (6A review M1): only the shelf's refresh button puts that row back to the hint; `revision`
// also rises on every history save and only re-reads the list.
export function AssetTransferPanel({
  ctx,
  filter = 'all',
  revision = 0,
  refresh = 0,
  onPreview,
  variant = 'popover',
  onOpen
}: {
  ctx: ShelfContext
  filter?: AssetFilter
  revision?: number
  refresh?: number
  onPreview?: (a: AssetItem) => void
  variant?: 'popover' | 'shelf'
  onOpen?: (a: AssetItem, say: (m: AssetNote) => void) => void
}): JSX.Element {
  const tr = useT(),
    root = useRef<HTMLDivElement>(null),
    life = useRef(false),
    loadId = useRef(0),
    stop = useRef<() => void>(() => {}),
    thumbs = useRef(new Map<string, string | null>())
  const popover = variant !== 'shelf'
  const [list, setList] = useState<AssetItem[]>([]),
    [total, setTotal] = useState(0),
    // Receipts whose file is gone / lies outside this chat's scope: counted under the list, never dropped in silence
    [unlisted, setUnlisted] = useState({ gone: 0, outside: 0 }),
    // Files with no write receipt, only spotted by the before / after folder scan: listed last, folded by default (2026-12-15)
    [maybeTotal, setMaybeTotal] = useState(0),
    [showMaybe, setShowMaybe] = useState(false),
    [boxes, setBoxes] = useState<AssetBoxes>(empty),
    [front, setFront] = useState<Partial<Record<BoxId, string>>>({})
  const [source, setOrigin] = useState<Origin>('chat'),
    [picked, pick] = useState(''),
    [dest, setDest] = useState<BoxId | 'canvas'>('canvas'),
    [msg, setMsg] = useState<Message>('ready'),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false)
  const maybeId = useId()
  const origin: Origin = popover ? source : 'chat'
  const live = () => life.current && stillHere(ctx)
  // The opener reports into this row later (after an IPC, after the dialog closes): only while this panel is mounted
  const say = (m: AssetNote) => {
    if (life.current) setMsg(m)
  }
  const load = async (offset = 0) => {
    const stamp = ++loadId.current
    setLoading(true)
    try {
      const [library, bs] = await Promise.all([
        window.api.assetShelf.catalog(ctx, offset, filter),
        popover ? window.api.assetShelf.boxes(ctx.projectId) : null
      ])
      if (!live() || stamp !== loadId.current) return
      if (library.ok) {
        setTotal(library.value.total)
        setMaybeTotal(library.value.maybe ?? 0)
        setUnlisted({ gone: library.value.gone, outside: library.value.outside })
        setList((old) =>
          offset
            ? [...new Map([...old, ...library.value.items].map((a) => [a.id, a])).values()]
            : library.value.items
        )
      } else if (library.reason !== 'missing') setMsg(library.reason)
      if (bs) {
        if (bs.ok) setBoxes(bs.value)
        else setMsg(bs.reason)
      }
    } catch {
      if (live()) setMsg('unavailable')
    } finally {
      if (live() && stamp === loadId.current) setLoading(false)
    }
  }
  useEffect(() => {
    life.current = true
    setShowMaybe(false)
    void load()
    return () => {
      life.current = false
      loadId.current++
      stop.current()
      thumbs.current.clear()
    }
  }, [ctx.projectId, ctx.historyKey, ctx.moduleId, ctx.frameId, ctx.leafId])
  const previousQuery = useRef({ filter, revision, refresh })
  useEffect(() => {
    const old = previousQuery.current
    if (old.filter === filter && old.revision === revision && old.refresh === refresh) return
    previousQuery.current = { filter, revision, refresh }
    if (old.filter !== filter) {
      setList([])
      pick('')
    }
    // Only the shelf's refresh button (end of the filter row) starts from the hint again, like the popover's own「刷新」;
    // a history save (revision) mid-turn must not wipe「已放置 / 已满 / 文件缺失」(6A review M1)
    if (!popover && old.refresh !== refresh) setMsg('ready')
    if (old.filter !== filter || old.revision !== revision) void load()
  }, [filter, revision, refresh])
  const all =
    origin === 'chat'
      ? list
      : boxes[origin].filter((a) => filter === 'all' || assetCategory(a.kind) === filter)
  // Boxes are the user's own picks: only this chat's list splits off the unreceipted ones
  const rows = origin === 'chat' ? all.filter((a) => !a.maybe) : all,
    maybeRows = origin === 'chat' ? all.filter((a) => a.maybe) : [],
    sureTotal = total - maybeTotal,
    visible = showMaybe ? [...rows, ...maybeRows] : rows
  const item = visible.find((a) => a.id === picked) ?? visible.find((a) => a.ref)
  const boxLabel = (id: BoxId) => tr(id === 'review' ? 'chat.assetShelf.review' : 'chat.assetShelf.reference')
  const destOf = (p: { x: number; y: number }): DropTarget<Target> | null => {
    const el = document.elementFromPoint(p.x, p.y)
    const box = el?.closest<HTMLElement>('[data-asset-box]')
    if (box && root.current?.contains(box)) {
      const id = box.dataset.assetBox as BoxId
      return { el: box, key: 'box-' + id, value: { kind: 'box', box: id } }
    }
    const proxy = el?.closest<HTMLElement>('[data-asset-canvas]')
    if (proxy && root.current?.contains(proxy))
      return { el: proxy, key: 'canvas-proxy', value: { kind: 'canvas', frameId: ctx.frameId } }
    const can = canvasLanding(el, p.x, p.y, ctx)
    return can ? { el: el!.closest<HTMLElement>('.cframe')!, key: can.frameId, value: can } : null
  }
  const perform = async (ref: AssetRef, t: Target, active: () => boolean): Promise<DropEffects | null> => {
    const alive = () => active() && live()
    if (!alive()) return null
    setBusy(true)
    try {
      if (t.kind === 'box') {
        const r = await window.api.assetShelf.add(ctx.projectId, t.box, ref)
        if (!alive()) return null
        if (!r.ok) {
          setMsg(r.reason)
          return null
        }
        const bs = await window.api.assetShelf.boxes(ctx.projectId)
        if (!alive()) return null
        if (!bs.ok) {
          setMsg(bs.reason)
          return null
        }
        setBoxes(bs.value)
        setFront((prev) => ({ ...prev, [t.box]: r.value.id }))
        setMsg(r.value.duplicate ? 'sameBox' : 'added')
        const el = await landingElement(
          () =>
            root.current?.querySelector<HTMLElement>('[data-asset-box="' + t.box + '"] .asset-shelf-mini') ??
            null,
          alive
        )
        return el ? { target: el, fresh: !r.value.duplicate } : null
      }
      const r = await placeConversationAsset(ctx, ref, t, alive, popover ? undefined : { keepMaximized: true })
      if (!alive()) return null
      if (!r.ok) {
        setMsg(r.reason)
        return null
      }
      // The shelf's row button keeps a maximized chat maximized: the node is in the Frame behind it
      setMsg(popover ? (r.value.reused ? 'located' : 'placed') : placedNote(r.value.reused, !!useStore.getState().maximizedNode))
      const el = await landingElement(
        () =>
          document.querySelector<HTMLElement>(
            '.cfile-node[data-node-id="' + CSS.escape(r.value.nodeId) + '"]'
          ),
        alive,
        t.centerX === undefined || r.value.reused
      )
      return el ? { target: el, fresh: !r.value.reused } : null
    } catch {
      if (alive()) setMsg('unavailable')
      return null
    } finally {
      if (life.current) setBusy(false)
    }
  }
  const start = (e: React.PointerEvent<HTMLButtonElement>, a: AssetItem) => {
    if (busy || !a.ref || !e.isPrimary || e.button !== 0) return
    const visual = e.currentTarget.querySelector<HTMLElement>('[data-asset-visual]')
    if (!visual) return
    if (e.pointerType === 'touch' && !(e.target as Element).closest('[data-asset-visual]')) return
    const ref = a.ref
    stop.current = beginAssetTransfer(e.nativeEvent, visual, {
      hit: destOf,
      hover: (t) => setMsg(t?.value.kind === 'box' ? 'overBox' : t ? 'overCanvas' : 'ready'),
      cancel: () => {
        if (life.current) setMsg('cancel')
      },
      drop: (t, alive) => perform(ref, t, alive)
    })
  }
  const change = (o: Origin) => {
    setOrigin(o)
    pick('')
  }
  // Only this chat is one provenance scope. Project boxes may contain identical sequence numbers
  // from unrelated conversations and retain their original source labels and order.
  const groupReceipts = !!onPreview && origin === 'chat'
  const assetRow = (a: AssetItem) => (
    <div key={a.id} className="cs-asset-line">
      <button
        className="asset-shelf-row"
        type="button"
        data-asset-id={a.id}
        disabled={!a.ref}
        aria-pressed={popover ? a.id === item?.id : undefined}
        data-tip={popover ? undefined : tr('chat.shelf.openFull', { name: a.title })}
        onPointerDown={(e) => start(e, a)}
        onDragStart={(e) => e.preventDefault()}
        // In the shelf a click opens the row full screen; the compatibility click after a drag never gets here
        // (assetTransferGesture's fence swallows it — Review Focus 4)
        onClick={() => (popover ? pick(a.id) : onOpen?.(a, say))}
      >
        <Glyph item={a} cache={thumbs.current} />
        <span className="asset-shelf-copy">
          <b>{a.title}</b>
          <small>
            {a.action === 'produced' ? tr('chat.out.run') : tr('chat.out.runModified')}
            {a.tree ? ' · ' + tr('chat.workbar.tree', { name: a.tree }) : ''}
            {a.where ? ' · ' + a.where : ''}
            {a.seq === null
              ? ' · ' + tr('chat.assetShelf.legacy')
              : !groupReceipts &&
                ' · ' +
                  tr('chat.assetShelf.originTurn', {
                    key:
                      !a.ref || a.ref.historyKey === ctx.historyKey
                        ? tr('chat.assetShelf.thisChat')
                        : a.ref.historyKey,
                    n: a.seq
                  })}
          </small>
        </span>
        <span className="asset-shelf-grip" aria-hidden="true">
          ⠿
        </span>
      </button>
      {onPreview && (
        <button
          type="button"
          disabled={!a.ref}
          className="ui-btn ui-btn--sm ui-btn--icon ui-btn--ghost cs-preview-file"
          aria-label={tr('chat.shelf.preview', { name: a.title })}
          data-tip={tr('chat.shelf.preview', { name: a.title })}
          data-preview-id={a.id}
          onClick={() => onPreview(a)}
        >
          <EyeIcon size={14} />
        </button>
      )}
      {!popover && (
        <button
          type="button"
          disabled={!a.ref || busy}
          className="ui-btn ui-btn--sm ui-btn--icon ui-btn--ghost cs-place-file"
          data-place-id={a.id}
          data-tip={tr('chat.shelf.placeOnCanvas')}
          aria-label={tr('chat.shelf.placeNamed', { name: a.title })}
          onClick={() => a.ref && void perform(a.ref, { kind: 'canvas', frameId: ctx.frameId }, () => true)}
        >
          <MoveInIcon size={14} />
        </button>
      )}
    </div>
  )
  const text =
    msg === 'placedBehind' || msg === 'locatedBehind'
      ? tr(msg === 'placedBehind' ? 'chat.shelf.placedBehind' : 'chat.shelf.locatedBehind')
      : !popover && msg === 'ready'
        ? tr('chat.shelf.assetHint')
        : msg.startsWith('open-')
          ? tr(openFailKey(msg.slice(5) as AssetProblem))
          : tr(('chat.assetShelf.' + msg) as 'chat.assetShelf.ready')
  const receiptList = (xs: AssetItem[]) =>
    groupReceipts
      ? shelfSections(xs, (a) => a.seq).map((section) => (
          <section
            key={section.source ?? 'legacy'}
            className="cs-source-section"
            data-receipt-section={section.source ?? 'legacy'}
          >
            <div className="cs-log-head">
              <strong>
                {replyTime(section.source) ?? tr('chat.workbar.earlier')}
              </strong>
              <small>{section.rows.length}</small>
            </div>
            <div className="cs-row-group">{section.rows.map(assetRow)}</div>
          </section>
        ))
      : xs.map(assetRow)
  return (
    <div ref={root} className="asset-shelf-panel" data-testid="asset-transfer-panel" data-variant={variant}>
      {popover && (
        <div className="asset-shelf-boxes">
          {BOX_IDS.map((id) => {
            const a = boxes[id].find((x) => x.id === front[id]) ?? boxes[id].at(-1)
            return (
              <div key={id} className="asset-shelf-box" data-asset-box={id}>
                <button
                  type="button"
                  className="asset-shelf-boxhead"
                  aria-pressed={origin === id}
                  onClick={() => change(id)}
                >
                  <FolderOpenIcon size={14} />
                  <b>{boxLabel(id)}</b>
                  <small>{boxes[id].length}</small>
                </button>
                {a ? (
                  <button
                    type="button"
                    className="asset-shelf-mini"
                    onPointerDown={(e) => start(e, a)}
                    onDragStart={(e) => e.preventDefault()}
                    onClick={() => {
                      setOrigin(id)
                      pick(a.id)
                    }}
                  >
                    <Glyph item={a} cache={thumbs.current} />
                    <span>{a.title}</span>
                  </button>
                ) : (
                  <span className="asset-shelf-hint">{tr('chat.assetShelf.dropBox')}</span>
                )}
              </div>
            )
          })}
        </div>
      )}
      {popover && (
        <div className="asset-shelf-tools">
          <label>
            {tr('chat.assetShelf.source')}{' '}
            <select
              aria-label={tr('chat.assetShelf.source')}
              value={origin}
              onChange={(e) => change(e.target.value as Origin)}
            >
              <option value="chat">{tr('chat.assetShelf.thisChat')}</option>
              {BOX_IDS.map((x) => (
                <option key={x} value={x}>
                  {boxLabel(x)}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={loading || busy}
            onClick={() => {
              setMsg('ready')
              void load()
            }}
          >
            {tr('chat.assetShelf.refresh')}
          </button>
        </div>
      )}
      <div className="asset-shelf-items" aria-label={tr('chat.assetShelf.sources')}>
        {receiptList(rows)}
        {!rows.length && !maybeTotal && <p>{tr(loading ? 'chat.assetShelf.loading' : 'chat.assetShelf.empty')}</p>}
        {origin === 'chat' && rows.length < sureTotal && (
          <button type="button" disabled={loading} onClick={() => void load(list.length)}>
            {tr('chat.assetShelf.more')} <ChevronDownIcon size={12} />
          </button>
        )}
        {origin === 'chat' && maybeTotal > 0 && rows.length >= sureTotal && (
          <div className="asset-shelf-maybe" data-asset-maybe={maybeTotal}>
            <button
              type="button"
              className="ui-btn ui-btn--sm ui-btn--ghost asset-shelf-maybe-toggle"
              aria-expanded={showMaybe}
              aria-controls={maybeId}
              title={tr('chat.assetShelf.maybeHint')}
              onClick={() => {
                const open = !showMaybe
                setShowMaybe(open)
                if (open && !maybeRows.length && list.length < total) void load(list.length)
              }}
            >
              <ChevronRightIcon size={12} className="cs-turn-chevron" />
              {tr('chat.assetShelf.maybe', { n: maybeTotal })}
            </button>
            <MotionDisclosure open={showMaybe} id={maybeId} className="asset-shelf-maybe-body">
              <p className="asset-shelf-maybe-hint">{tr('chat.assetShelf.maybeHint')}</p>
              {receiptList(maybeRows)}
              {list.length < total && maybeRows.length > 0 && (
                <button type="button" disabled={loading} onClick={() => void load(list.length)}>
                  {tr('chat.assetShelf.more')} <ChevronDownIcon size={12} />
                </button>
              )}
            </MotionDisclosure>
          </div>
        )}
        {origin === 'chat' && !loading && (unlisted.gone > 0 || unlisted.outside > 0) && (
          <p className="asset-shelf-unlisted" data-unlisted={unlisted.gone + ',' + unlisted.outside}>
            {unlisted.gone > 0 && tr('chat.assetShelf.goneCount', { n: unlisted.gone })}
            {unlisted.gone > 0 && unlisted.outside > 0 && ' '}
            {unlisted.outside > 0 && tr('chat.assetShelf.outsideCount', { n: unlisted.outside })}
          </p>
        )}
      </div>
      {popover && (
        <div className="asset-shelf-placement">
          <span data-asset-canvas>{tr('chat.assetShelf.dropCanvas')}</span>
          <select
            value={dest}
            aria-label={tr('chat.assetShelf.target')}
            onChange={(e) => setDest(e.target.value as typeof dest)}
          >
            <option value="canvas">{tr('chat.assetShelf.canvas')}</option>
            {BOX_IDS.map((x) => (
              <option key={x} value={x}>
                {boxLabel(x)}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!item?.ref || busy}
            onClick={() =>
              item?.ref &&
              void perform(
                item.ref,
                dest === 'canvas' ? { kind: 'canvas', frameId: ctx.frameId } : { kind: 'box', box: dest },
                () => true
              )
            }
          >
            {tr('chat.assetShelf.place')}
          </button>
        </div>
      )}
      {/* The shelf keeps this row's height whatever it says (two lines, final fix B3 — it never changes): the new sentence
          fades in over the old one (SwapText), past two lines it ends in an ellipsis and the title has all of it; the popover
          shows its text as before */}
      <p className="asset-shelf-status" role="status" data-asset-status={msg} title={popover ? undefined : text}>
        {popover ? text : <SwapText text={text} />}
      </p>
    </div>
  )
}
