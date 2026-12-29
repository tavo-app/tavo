import { useContext, useId, useRef, useState } from 'react'
import { segmentTime } from '../../../../shared/execTrace.ts'
import type { PluginInfo } from '../../../../shared/types'
import { useT } from '../../i18n.ts'
import { useInterval, useOnElement } from '../../ui/effects'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { PaneHiddenContext } from '../workspace/paneVisibility'
import type { CapsuleModel } from './capsuleModel.ts'
import { ExecRow } from './ExecRow'
import { durText } from '../../../../shared/execWords.ts'
import type { ExecItem, Turn } from './reduce.ts'
import { SummaryCapsule } from './SummaryCapsule.tsx'

export interface CapsuleOpen { live?: boolean; done?: boolean }

/** 列表最多先画这么多行：长跑的一段有几百步，每秒整张重画会拖慢画布。前面的点一下再画 */
const ROWS = 60

/** 此刻，每 ms 毫秒走一次；`on` 为假或面板在屏外时停住（侧栏那些 5 秒 / 1 分钟一跳的用 team/useTeamBriefs 的 useNowTick） */
export function useRunNow(on: boolean, ms = 1000): number {
  const hidden = useContext(PaneHiddenContext)
  const [now, setNow] = useState(() => Date.now())
  useInterval(() => setNow(Date.now()), on && !hidden ? ms : null)
  return now
}

export function ExecRun({ model, turns, execs, live, assistant = false, open, onOpen, leafId, pluginIds, plugins, extra }: {
  model: CapsuleModel
  turns: readonly Turn[]
  /** 进明细的调用（卡片工具 / 记忆 / 助理文件各有自己的呈现，已经滤掉） */
  execs: readonly ExecItem[]
  live: boolean
  /** 个人助理的窄面板：进行中也不自动展开 */
  assistant?: boolean
  open?: CapsuleOpen
  onOpen?: (next: CapsuleOpen) => void
  leafId?: string
  pluginIds?: readonly string[]
  plugins?: readonly PluginInfo[]
  /** 摘要行右边的东西（「时间线」按钮） */
  extra?: JSX.Element | null
}): JSX.Element {
  const tr = useT(), listId = useId()
  const now = useRunNow(live)
  const shown = model.expandable && (live ? open?.live ?? !assistant : !!open?.done)
  const time = segmentTime(turns, live ? now : undefined)
  // 重试 / 恢复 / 排队时那句话才是重点，不拿用时盖住它
  const timed = time && (model.kind === 'done' || model.kind === 'tool' || model.kind === 'working')
  const lead = timed ? {
    text: tr(live ? 'chat.run.on' : 'chat.run.done', { t: durText(time.used, tr) }),
    ...(time.waited >= 1000 ? { wait: tr('chat.run.waited', { t: durText(time.waited, tr) }) } : {}),
    only: live && shown
  } : undefined
  return (
    <div className="ac-execs">
      <div className="ac-tsum-line">
        <SummaryCapsule model={model} expanded={shown} listId={listId} lead={lead} plugins={plugins} carry={live ? `live:${leafId ?? ''}` : undefined}
          onToggle={() => onOpen?.(live ? { live: !shown } : { done: !shown })} />
        {extra}
      </div>
      {model.expandable && <MotionDisclosure open={shown} id={listId} className="ac-execs-panel">
        {() => <ExecList execs={execs} live={live} now={now} thinking={model.kind === 'working'} leafId={leafId} pluginIds={pluginIds} plugins={plugins} />}
      </MotionDisclosure>}
    </div>
  )
}

function ExecList({ execs, live, now, thinking, leafId, pluginIds, plugins }: {
  execs: readonly ExecItem[]; live: boolean; now: number; thinking: boolean
  leafId?: string; pluginIds?: readonly string[]; plugins?: readonly PluginInfo[]
}): JSX.Element {
  const tr = useT(), box = useRef<HTMLDivElement>(null)
  /** 用户自己往上翻了、或点开了某一步：不再跟着新的一步往下走，翻回底部才恢复 */
  const free = useRef(false)
  const [cut, setCut] = useState(false), [all, setAll] = useState(false)
  const from = all ? 0 : Math.max(0, execs.length - ROWS)
  // 只有进行中的才要跟到底；做完的从头看，上沿淡不淡由 onScroll 说了算。
  // 在 ResizeObserver 的头一次回调里量（浏览器刚排完版、还没画）：直接在提交后量会逼整页当场重排，切视图时每段都付一次
  useOnElement(box, (el) => {
    if (!live) return
    const ro = new ResizeObserver(() => {
      ro.disconnect()
      if (!free.current) el.scrollTop = el.scrollHeight
      setCut(el.scrollTop > 2)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, { key: `${execs.length}:${live}:${thinking}` })
  return (
    <div ref={box} className="ac-execs-list" role="region" aria-label={tr('chat.ml.toolsAria')} tabIndex={0} data-cut={cut ? '' : undefined}
      onScroll={(e) => {
        const el = e.currentTarget
        free.current = el.scrollTop + el.clientHeight < el.scrollHeight - 4
        setCut(el.scrollTop > 2)
      }}>
      {from > 0 && <button type="button" className="ac-exec-earlier ui-btn ui-btn--ghost ui-btn--sm" onClick={() => { free.current = true; setAll(true) }}>{tr('chat.run.earlier', { n: from })}</button>}
      {execs.slice(from).map((item) => (
        <ExecRow key={item.execId} item={item} now={now} leafId={leafId} pluginIds={pluginIds} plugins={plugins}
          onExpand={() => { free.current = true }} />
      ))}
      {live && thinking && <div className="ac-exec-row ac-exec-think"><span className="ac-exec-label">{tr('chat.run.thinking')}</span></div>}
    </div>
  )
}
