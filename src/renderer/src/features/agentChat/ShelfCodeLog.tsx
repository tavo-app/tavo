import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useT } from '../../i18n'
import { shelfSections } from '../../../../shared/conversationShelf'
import type { AssetProblem, CodeDiff, CodeLog, CodeRound } from '../../../../shared/assetTransfer'
import { outputKindOf } from '../../../../shared/turnOutputOps'
import type { ShelfFeed } from './conversationShelfFeed'
import { CodeIcon, ChevronLeftIcon, ChevronRightIcon } from '../../ui/Icons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { SwapText } from '../../ui/motion/SwapText'
import type { FullOpen } from './shelfFullOpen'
import { openFailKey } from './AssetTransferPanel'
import { DiffBlock, DiffStat } from './DiffBlock'
const OP = { add: 'chat.diff.add', update: 'chat.diff.update', delete: 'chat.diff.delete' } as const
/** 一个文件的改动，按轮次从新到旧。内容来自对话记录里已有的回执，不是文件副本；文件本身只经「全屏打开」去看 */
function FileDiff({ feed, path, revision, rounds }: { feed: ShelfFeed; path: string; revision: number; rounds: CodeRound[] }): JSX.Element {
  const tr = useT(),
    [diff, setDiff] = useState<CodeDiff | null>(null),
    [failed, fail] = useState(false)
  useEffect(() => {
    let live = true
    window.api.assetShelf.codeDiff(feed.ctx, path).then(
      (r) => {
        if (!live) return
        fail(!r.ok)
        if (r.ok) setDiff(r.value)
      },
      () => {
        if (live) fail(true)
      }
    )
    return () => {
      live = false
    }
  }, [feed, path, revision])
  if (!diff)
    return (
      <p role="status" className="cs-copy">
        {tr(failed ? 'chat.assetShelf.unavailable' : 'chat.assetShelf.loading')}
      </p>
    )
  return (
    <div className="cs-records">
      {diff.rounds.map((r) => {
        const evidence = rounds.find((x) => x.round === r.round)?.evidence ?? 'observed'
        return (
          <section className="cs-diff-round" key={r.round} data-diff-round={r.round}>
            <div className="cs-log-head">
              <strong>{r.round ? tr('chat.workbar.round', { n: r.round }) : tr('chat.workbar.noRound')}</strong>
              <small data-evidence={evidence}>{tr(evidence === 'confirmed' ? 'chat.workbar.confirmed' : 'chat.workbar.observed')}</small>
            </div>
            {r.more > 0 && <p className="cs-hint">{tr('chat.workbar.diffMore', { n: r.more })}</p>}
            {r.changes.map((c, i) => (
              <DiffBlock key={i} change={c} />
            ))}
            {!r.changes.length && <p className="cs-hint">{tr('chat.workbar.noDiff')}</p>}
          </section>
        )
      })}
      {diff.older > 0 && <p className="cs-hint">{tr('chat.workbar.diffOlder', { n: diff.older })}</p>}
    </div>
  )
}
export function ShelfCodeLog({ feed, revision, open: openFull }: { feed: ShelfFeed; revision: number; open: FullOpen }): JSX.Element {
  const tr = useT(),
    [log, setLog] = useState<CodeLog | null>(null),
    [failed, fail] = useState(false)
  const [scope, setScope] = useState('all'),
    [limit, setLimit] = useState(8),
    [file, open] = useState('')
  // Files only the before / after terminal diff saw, with no edit receipt in any shown round: folded under the rest (2026-12-15)
  const [showMaybe, setShowMaybe] = useState(false),
    maybeId = useId()
  // The detail's「全屏打开」(Task 6B) could not get the file: why, under the title (slides in, never a hard cut). The sentence
  // keeps its last reason while it folds away and changes through SwapText (Fix round 1, Ruling 25 · m3)
  const [openFail, setOpenFail] = useState<AssetProblem | null>(null),
    lastFail = useRef<AssetProblem | null>(null),
    failId = useId()
  if (openFail) lastFail.current = openFail
  // The detail page now showing ('' = the list, or this log is gone): a slow codeFile answer for a page the user already
  // left opens nothing (m1)
  const showing = useRef(file)
  const region = useRef<HTMLElement>(null),
    back = useRef<HTMLButtonElement>(null),
    last = useRef('')
  useLayoutEffect(() => {
    showing.current = file
    setOpenFail(null)
    if (file) {
      last.current = file
      back.current?.focus({ preventScroll: true })
    } else if (last.current) {
      region.current
        ?.querySelector<HTMLElement>('[data-code-path="' + CSS.escape(last.current) + '"]')
        ?.focus({ preventScroll: true })
      last.current = ''
    }
  }, [file])
  useEffect(
    () => () => {
      showing.current = ''
    },
    []
  )
  useEffect(() => {
    let live = true
    window.api.assetShelf.code(feed.ctx).then(
      (r) => {
        if (!live) return
        if (r.ok) {
          setLog(r.value)
          fail(false)
        } else if (r.reason === 'missing') {
          setLog({ files: [], latestRound: 0, outside: 0 })
          fail(false)
        } else fail(true)
      },
      () => {
        if (live) fail(true)
      }
    )
    return () => {
      live = false
    }
  }, [feed, revision])
  if (failed || !log)
    return (
      <p role="status" className="cs-copy">
        {tr(failed ? 'chat.assetShelf.unavailable' : 'chat.assetShelf.loading')}
      </p>
    )
  const round = (n: number) => (n ? tr('chat.workbar.round', { n }) : tr('chat.workbar.noRound'))
  const f = log.files.find((x) => x.path === file)
  if (f) {
    // The log lists relative display paths only: the main process opens one only if this chat's own log lists it
    // (assetShelf:codeFile — realpath under the archived work root, guard, regular file)
    const openFile = () => {
      setOpenFail(null)
      window.api.assetShelf.codeFile(feed.ctx, f.path).then(
        (r) => {
          if (showing.current !== f.path) return
          if (r.ok) openFull({ path: r.value.path, title: f.path, kind: outputKindOf(r.value.path) })
          else setOpenFail(r.reason)
        },
        () => {
          if (showing.current === f.path) setOpenFail('unavailable')
        }
      )
    }
    // The open-failure sentences (chat.shelf.openFail.<reason>, final fix B2): a code file is never placed, and `scope` here
    // is mostly the guard refusing a protected file (or one outside the project) — the sentence says exactly that
    const failText = openFail ?? lastFail.current ?? 'unavailable'
    return (
      <article className="cs-code-detail">
        <button type="button" className="cs-link" data-cs-back="" ref={back} onClick={() => open('')}>
          <ChevronLeftIcon size={14} />
          {tr('chat.workbar.fileList')}
        </button>
        <div className="cs-code-title">
          <h4>{f.shown ?? f.path}</h4>
          <button type="button" className="ui-btn ui-btn--sm" data-code-full="" onClick={openFile}>
            {tr('chat.shelf.openFullShort')}
          </button>
        </div>
        <MotionDisclosure open={!!openFail} id={failId} className="cs-code-fail">
          <p role="status" className="cs-copy">
            <SwapText text={tr(openFailKey(failText))} />
          </p>
        </MotionDisclosure>
        {f.tree && <p className="cs-copy">{tr('chat.workbar.tree', { name: f.tree })}</p>}
        <p className="cs-copy">{tr('chat.workbar.fileHistory')}</p>
        <FileDiff key={f.path} feed={feed} path={f.path} revision={revision} rounds={f.rounds} />
      </article>
    )
  }
  const n = scope === 'latest' ? log.latestRound : Number(scope),
    matched = log.files
      .map((f) => ({ ...f, rounds: scope === 'all' ? f.rounds : f.rounds.filter((r) => r.round === n) }))
      .filter((f) => f.rounds.length)
  const sure = matched.filter((f) => f.rounds.some((r) => r.evidence === 'confirmed')),
    maybe = matched.filter((f) => !f.rounds.some((r) => r.evidence === 'confirmed'))
  const list = (xs: typeof matched) =>
    shelfSections(xs, (f) => f.rounds[0].round).map((section) => (
      <section className="cs-source-section" key={section.source} data-code-round={section.source}>
        <div className="cs-log-head">
          <strong>{round(section.source ?? 0)}</strong>
          <small>{section.rows.length}</small>
        </div>
        <div className="cs-code-rows cs-row-group">
          {section.rows.map((f) => (
            <button
              type="button"
              className="cs-code-row"
              key={f.path}
              data-code-path={f.path}
              onClick={() => open(f.path)}
            >
              <CodeIcon size={16} />
              <span>
                <b>{f.shown ?? f.path}</b>
                <small>
                  {f.tree ? tr('chat.workbar.tree', { name: f.tree }) + ' · ' : ''}
                  {f.rounds[0].op ? tr(OP[f.rounds[0].op]) + ' · ' : ''}
                  {tr(
                    f.rounds[0].evidence === 'confirmed'
                      ? 'chat.workbar.confirmed'
                      : 'chat.workbar.observed'
                  )}
                  {f.rounds.length > 1 ? ' · ' + tr('chat.workbar.roundCount', { n: f.rounds.length }) : ''}
                </small>
              </span>
              <DiffStat added={f.rounds[0].added ?? 0} removed={f.rounds[0].removed ?? 0} />
            </button>
          ))}
        </div>
      </section>
    ))
  const rounds = [...new Set(log.files.flatMap((f) => f.rounds.map((r) => r.round)))].sort((a, b) => b - a)
  return (
    <section ref={region} className="cs-code-log">
      <div className="cs-log-head">
        <strong>{tr('chat.workbar.fileCount', { n: sure.length })}</strong>
        <select
          aria-label={tr('chat.workbar.roundFilter')}
          value={scope}
          onChange={(e) => {
            setScope(e.target.value)
            setLimit(8)
          }}
        >
          <option value="all">{tr('chat.workbar.allRounds')}</option>
          <option value="latest">{tr('chat.workbar.latestRound')}</option>
          {rounds.map((r) => (
            <option key={r} value={r}>
              {round(r)}
            </option>
          ))}
        </select>
      </div>
      {list(sure.slice(0, limit))}
      {!matched.length && <p className="cs-copy">{tr('chat.workbar.noCode')}</p>}
      {sure.length > limit && (
        <button type="button" className="cs-link" onClick={() => setLimit((n) => n + 12)}>
          {tr('chat.assetShelf.more')}
        </button>
      )}
      {maybe.length > 0 && (
        <div className="cs-code-maybe" data-code-maybe={maybe.length}>
          <button
            type="button"
            className="ui-btn ui-btn--sm ui-btn--ghost cs-code-maybe-toggle"
            aria-expanded={showMaybe}
            aria-controls={maybeId}
            title={tr('chat.workbar.maybeHint')}
            onClick={() => setShowMaybe(!showMaybe)}
          >
            <ChevronRightIcon size={12} className="cs-turn-chevron" />
            {tr('chat.assetShelf.maybe', { n: maybe.length })}
          </button>
          <MotionDisclosure open={showMaybe} id={maybeId} className="cs-code-maybe-body">
            <p className="cs-hint">{tr('chat.workbar.maybeHint')}</p>
            {list(maybe)}
          </MotionDisclosure>
        </div>
      )}
      {log.outside > 0 && <p className="cs-hint" data-code-outside={log.outside}>{tr('chat.workbar.codeOutside', { n: log.outside })}</p>}
      <p className="cs-hint">{tr('chat.workbar.codeHint')}</p>
    </section>
  )
}
