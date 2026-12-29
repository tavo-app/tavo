// 明细里的一行：一次工具调用 = 图标 + 动作 + 对象 + 用时，点开看输入输出 / 红绿 diff。
// **不要加 React.memo，也别按 item 的引用做 useMemo 依赖**：归约器原地改这个对象（见 MessageList.tsx 文件头）。
import { useId, useMemo, useRef, useState } from 'react'
import { execAction, type ExecAct } from '../../../../shared/execAction.ts'
import { fileChangesOf, totalsOf, type FileChange } from '../../../../shared/fileDiff'
import { asWritten } from '../../../../shared/execChanges'
import type { PluginInfo } from '../../../../shared/types'
import { useT } from '../../i18n.ts'
import { useOnElement } from '../../ui/effects'
import { ChevronDownIcon } from '../../ui/Icons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { prettyJson } from './ApprovalCard'
import { DiffBlock, DiffStat } from './DiffBlock'
import { ExecActIcon } from './ExecActIcon'
import { durText } from '../../../../shared/execWords.ts'
import type { ExecItem } from './reduce.ts'
import { ResourceLink } from './ToolResourceLink'
import { SubjectChips } from './SubjectChips'
import { besideChips, execWords, itemSubjects } from './toolSummary.ts'

/** 只看不改的几种 */
const READS: ReadonlySet<ExecAct> = new Set(['read', 'search', 'web', 'image', 'skill'])

/** 列表展开只控制条目数量；每条调用独立展开输入和输出，保留资源入口。 */
export function ExecRow({ item, now, leafId, pluginIds, plugins, onExpand }: {
  item: ExecItem
  /** 此刻：还在跑的这一步按它算已经用了多久 */
  now: number
  leafId?: string; pluginIds?: readonly string[]; plugins?: readonly PluginInfo[]
  /** 用户点开了这一行：别再跟着新的一步往下滚 */
  onExpand?: () => void
}): JSX.Element {
  const tr = useT()
  const [expanded, setExpanded] = useState(false)
  const detailId = useId()
  const headRef = useRef<HTMLButtonElement>(null), rowRef = useRef<HTMLDivElement>(null)
  // 点开以后把这一步顶到列表最上面：内容是一点点展开的，跟着它长；用户自己一滚就不管了
  useOnElement(rowRef, (el) => {
    const list = expanded ? el.closest<HTMLElement>('.ac-execs-list') : null
    if (!list) return
    const o = new ResizeObserver(() => { list.scrollTop = el.offsetTop - list.offsetTop })
    const stop = (): void => o.disconnect()
    o.observe(el)
    list.addEventListener('wheel', stop, { passive: true, once: true })
    list.addEventListener('pointerdown', stop, { once: true })
    return () => { stop(); list.removeEventListener('wheel', stop); list.removeEventListener('pointerdown', stop) }
  }, { key: String(expanded) })
  // 编辑类工具（Claude Edit / Write / MultiEdit、Codex file_change、omp edit）：能解出 diff 就显示 +N −M 与红绿行
  // 终端命令（Bash 里 sed / python 改文件）：主进程事后对比出的改动在 item.changes
  // 只读的命令（cat / rg…）不挂改动：和下一步写入挨得太近时，那一步的改动会被算到它头上
  const act = execAction(item).act
  const changes = useMemo<FileChange[]>(() => (READS.has(act) ? [] : item.kind === 'edit' ? fileChangesOf(item.detail ?? '').map((c) => asWritten(c, item.output)) : item.changes ? fileChangesOf(item.changes) : []), [act, item.kind, item.detail, item.changes, item.output])
  const totals = totalsOf(changes)
  const hasDetails = !!(item.detail || item.output)
  const who = itemSubjects(item, plugins), words = besideChips(execWords(item, tr, plugins), who), run = item.state === 'running'
  // 没记过时间就不写；还在跑的不到一秒也不写，免得一行字刚出来就在跳
  const ms = item.at === undefined ? undefined : run ? now - item.at : item.end === undefined ? undefined : item.end - item.at
  return (
    <div ref={rowRef} className={`ac-exec-row ac-exec-${item.state}`} data-inner={item.inner ? '' : undefined}>
      <button ref={headRef} type="button" className="ac-exec-row-head" data-hold-scroll="" disabled={!hasDetails}
        aria-expanded={hasDetails ? expanded : undefined} aria-controls={hasDetails && expanded ? detailId : undefined}
        onClick={() => {
          if (expanded && document.getElementById(detailId)?.contains(document.activeElement)) headRef.current?.focus()
          if (!expanded) onExpand?.()
          setExpanded(v => !v)
        }}>
        <ExecActIcon act={act} />
        <span className="ac-exec-label">{words.verb && <b>{words.verb}</b>}{words.verb && ' '}<SubjectChips items={who} plugins={plugins} />{words.target}</span>
        {changes.length > 0 && <DiffStat added={totals.added} removed={totals.removed} />}
        {item.state === 'failed' && <span className="ac-exec-status">{tr('chat.ml.failed')}</span>}
        {ms !== undefined && (!run || ms >= 1000) && <span className="ac-exec-time">{durText(ms, tr, !run)}</span>}
        {hasDetails && <ChevronDownIcon size={12} className={`ac-exec-chevron${expanded ? ' expanded' : ''}`} />}
      </button>
      <div className="ac-exec-private-details" data-room-task-private={item.roomTaskPrivate === true ? '' : undefined}>
      {!!item.resources?.length && <div className="ac-resource-links">
        {item.resources.map((resource) => <ResourceLink key={resource.uri} resource={resource} leafId={leafId} pluginIds={pluginIds} />)}
      </div>}
      {hasDetails && <MotionDisclosure open={expanded} id={detailId} className="ac-exec-body">{() => <>
          {changes.length > 0 && changes.map((c, i) => <DiffBlock key={c.path + i} change={c} />)}
          {/* 编辑类工具：diff 就是它的内容，不再叠一份入参 JSON；终端命令：diff 在上，命令本身仍要给人看 */}
          {(item.kind !== 'edit' || changes.length === 0) && item.detail && <pre className="ac-exec-pre">{prettyJson(item.detail)}</pre>}
          {item.output && <pre className="ac-exec-pre">{prettyJson(item.output)}</pre>}
        </>}</MotionDisclosure>}
      </div>
    </div>
  )
}
