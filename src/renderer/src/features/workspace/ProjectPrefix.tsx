// 分屏侧栏项目行的两个固定格子：名字前面永远是文件夹（ProjectPrefix），执行状态在行尾（ProjectStatus，2026-12-22 从前缀位挪过去——
// 状态把文件夹换掉以后，项目行和对话行长得一样）。状态格没状态也占位，换的时候图标自己过渡（SwapIcon），名字宽度不动。
import { useEffect, useRef, useState, type JSX } from 'react'
import { FolderIcon } from '../../ui/Icons'
import { SwapIcon } from '../../ui/motion/SwapIcon'
import { Tag } from '../../ui/Tag'
import type { TagGlyph, TagTier, TagTone } from '../../ui/tagModel.ts'
import './projectPrefix.css'

export interface ProjectPrefixSpec { tier: TagTier; tone: TagTone; glyph: TagGlyph }
export interface PrefixShown { spec: ProjectPrefixSpec; label: string }

/** 这一格是哪个图标：状态图标 + 语气，没状态 = none。只有文案变（个数、提示句）id 不变，不误播过渡 */
export const prefixIdOf = (spec: ProjectPrefixSpec | null): string => (spec ? `${spec.glyph}-${spec.tone}` : 'none')

/** 「有状态 → 没状态」先保持上一个状态这么久（毫秒）。
 *  为什么要保持：turn.done 时运行态同步落下，完成档的提醒要等 listSessions() 的 IPC 回来才写，
 *  中间约 10–12ms 项目一个状态都没有，不保持就会「在跑 → 空 → 完成」闪一下。
 *  取 200：比 IPC 往返（实测十几毫秒）宽松十几倍，又短于用户能察觉「状态粘住不放」的时间；
 *  与 --dur-fast（150ms）同量级但这是 JS 计时器，CSS 令牌用不上，所以写成带注释的常量。 */
export const PREFIX_HOLD_MS = 200

/** 显示层的短暂保持（纯逻辑，组件只接线）：有状态立刻显示；变成没有时保持上一个，超时仍没有才放手；保持期间来了新状态直接换，不经过空格 */
export function createPrefixHold(onShown: (v: PrefixShown | null) => void, holdMs = PREFIX_HOLD_MS) {
  let shown: PrefixShown | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  const clear = (): void => { if (timer !== null) { clearTimeout(timer); timer = null } }
  return {
    set(v: PrefixShown | null): void {
      if (v) { clear(); shown = v; onShown(v); return }
      if (!shown || timer !== null) return
      timer = setTimeout(() => { timer = null; shown = null; onShown(null) }, holdMs)
    },
    dispose: clear
  }
}

export function ProjectPrefix(): JSX.Element {
  return <span className="project-prefix"><FolderIcon size={14} className="project-prefix-folder" /></span>
}

export function ProjectStatus({ spec, label }: { spec: ProjectPrefixSpec | null; label: string }): JSX.Element {
  // 当前有状态就直接画它（不落后一拍）；没有时画保持住的上一个（超时后 held 为 null → 空格）
  const [held, setHeld] = useState<PrefixShown | null>(null)
  const ctl = useRef<ReturnType<typeof createPrefixHold> | null>(null)
  if (!ctl.current) ctl.current = createPrefixHold(setHeld)
  const tier = spec?.tier, tone = spec?.tone, glyph = spec?.glyph
  useEffect(() => {
    ctl.current?.set(spec ? { spec, label } : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- spec 每次是新对象，按它的字段比
  }, [tier, tone, glyph, label])
  useEffect(() => () => ctl.current?.dispose(), [])
  const cur = spec ? { spec, label } : held
  return (
    <span className="project-prefix is-status">
      <SwapIcon id={prefixIdOf(cur?.spec ?? null)}>
        {cur && <Tag className="project-status" tier={cur.spec.tier} tone={cur.spec.tone} glyph={cur.spec.glyph} label={cur.label} iconOnly />}
      </SwapIcon>
    </span>
  )
}
