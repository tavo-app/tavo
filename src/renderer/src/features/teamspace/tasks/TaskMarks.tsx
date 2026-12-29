// 任务标记组（团队任务 UI b1，demo 1b / 1t）：列表行 / 详情头 / 窗口卡 / 时间线同一套 Tag（候选 A）。
// 显示哪几个、钩子挂哪只由 taskMarksModel 决定；这里只翻译与渲染，hook / className 原样透传到 Tag 根元素（验收脚本按它们取元素）。
import type { MouseEvent, PointerEvent } from 'react'
import { useT } from '../../../i18n.ts'
import { Tag, type TagSize } from '../../../ui/Tag'
import { MARK_SPEC, type Mark } from './taskMarksModel.ts'

export function MarkTag({ m, size = 'sm', onClick, onPointerDown }: {
  m: Mark; size?: TagSize; onClick?: (e: MouseEvent<HTMLButtonElement>) => void; onPointerDown?: (e: PointerEvent<HTMLElement>) => void
}): JSX.Element {
  const t = useT()
  const s = MARK_SPEC[m.kind]
  return (
    <Tag tier={s.tier} tone={s.tone} glyph={s.glyph} size={size} label={t(m.label.key, m.label.params)} title={m.title ? t(m.title.key, m.title.params) : undefined}
      className={m.className} onClick={onClick} onPointerDown={onPointerDown} {...m.hook} />
  )
}

export function TaskMarks({ marks, size = 'sm', className }: { marks: readonly Mark[]; size?: TagSize; className?: string }): JSX.Element | null {
  if (marks.length === 0) return null
  return <span className={`tk-marks${className ? ` ${className}` : ''}`}>{marks.map((m) => <MarkTag key={m.kind} m={m} size={size} />)}</span>
}
