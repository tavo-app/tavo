// 「用到 N 条记忆」（统一记忆第一期 Task 7）：宿主每轮把相关记忆拼进发给引擎的消息，并把用了哪几条记在这一轮上（turn.memoryUsed）。
// 助理回复下方一行轻摘要，默认收起；展开列出标题与来路（置顶 / 相关 / 经历），点一条打开记忆页定位到它。
// 第二期：来路芯片后面再跟一个命中的路（最强的一路：文件 > 时间 > 语义相近，同一个 .ui-chip）；只有关键词命中的不多出芯片。助理与 Bot 对话共用（MessageList 里画）。
// 折叠走 ui/motion/MotionDisclosure（展开 / 收起都有过渡、收起后卸载）；按钮只用 .ui-btn，样式只引用令牌（memory.css）。
import { useId, useState } from 'react'
import { useT } from '../../i18n.ts'
import type { T } from '../../../../shared/i18n/index.ts'
import type { MemoryUsed } from '../../../../shared/memoryUsed.ts'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { ChevronRightIcon } from '../../ui/Icons'
import { episodeText } from './episodeText.ts'
import './memory.css'

/** 一行最多一个「路」的芯片（英文下多个芯片会把标题挤没）：文件 > 时间 > 语义相近；只有关键词 → 没有。完整的 routes 仍在数据里 */
const ROUTE_PRIORITY = ['path', 'time', 'vector'] as const
function strongestRoute(m: MemoryUsed): (typeof ROUTE_PRIORITY)[number] | undefined {
  return ROUTE_PRIORITY.find((r) => m.routes?.includes(r))
}

/** 列表里的一条（纯函数、无 hook：单测直接调它拿到按钮验 onOpen） */
export function MemoryUsedItem({ m, onOpen, t }: { m: MemoryUsed; onOpen: (slug: string) => void; t: T }): JSX.Element {
  return (
    <li className="mem-used-item" data-memory-used-item={m.slug} data-via={m.via}>
      <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm mem-used-open" data-tip={t('assistant.used.open')} onClick={() => onOpen(m.slug)}>
        <span className="mem-used-title" dir="auto">{m.via === 'episode' ? episodeText(t, m.ep, m.title) : m.title}</span>
      </button>
      <span className="mem-used-chips">
        <span className="ui-chip">{t(`assistant.used.via.${m.via}`)}</span>
        {strongestRoute(m) && <span className="ui-chip" data-route={strongestRoute(m)}>{t(`assistant.used.route.${strongestRoute(m)!}`)}</span>}
      </span>
    </li>
  )
}

export function MemoryUsedFold({ used, onOpen, defaultOpen = false }: { used: readonly MemoryUsed[]; onOpen: (slug: string) => void; defaultOpen?: boolean }): JSX.Element | null {
  const t = useT()
  const id = useId()
  const [open, setOpen] = useState(defaultOpen)
  if (used.length === 0) return null
  return (
    <div className="mem-used" data-memory-used={used.length}>
      <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm mem-used-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        <ChevronRightIcon size={12} />
        {used.length === 1 ? t('assistant.used.labelOne') : t('assistant.used.label', { n: used.length })}
      </button>
      <MotionDisclosure open={open} id={id}>
        <ul className="mem-used-list" aria-label={t('assistant.used.aria')}>
          {used.map((m, i) => <MemoryUsedItem key={`${m.via}:${m.slug}:${i}`} m={m} onOpen={onOpen} t={t} />)}
        </ul>
      </MotionDisclosure>
    </div>
  )
}
