// 选项瓷片：从几样东西里选一样、每样有个形象。契约 docs/architecture/15e-选项瓷片契约.md，样式 .ui-pick（ui-controls.css）。
// 纯逻辑（排几列、方向键去哪、Tab 停哪）在 optionTilesModel.ts；这里只接线。文案全由调用方给。
import { useId, useLayoutEffect, useRef, useState, type AnimationEvent, type CSSProperties, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import { CheckIcon } from './Icons'
import { SemanticIcon } from './SemanticIcons'
import { pickFits, pickKeyPlan, pickLayout, pickMove, pickTabStop, type PickActivation, type PickOption, type PickVariant } from './optionTilesModel.ts'

export interface OptionTile extends PickOption {
  /** 名字：单行，放不下省略，全名在 title 里 */
  label: string
  /** 至多一个标记：默认 / 推荐 / 此前的声音 */
  tag?: string
  /** 一两句说明。安全设置里的话（权限档）不能只放在悬停里，所以单独占一行：网格里至多两行、夹断时全文在 title，成行时整段显示 */
  desc?: string
  /** 名字前的小标记。目前只有 warn（警示图标，色只给图标）：给「放开」这类要小心的选项一个不靠颜色的提示 */
  mark?: 'warn'
  /** 这张卡的主色色相（0–360），只在 tone="tinted" 且排成网格（有形象）时生效 */
  hue?: number
  /** 预览形态（variant="preview"）用：这一项自己的样子（色板 / 字号样张 / 额度条……），画在瓷片上半部，对读屏隐藏。整组都要给 */
  preview?: ReactNode
  /** 舞台形态（variant="stage"）用：舞台背景里的一幕（这一项的氛围），画在形象后面，对读屏隐藏。可以不给（只有形象和聚光）。
   *  一次性的动效挂在舞台的 data-pop 上（刚被选中时才有），平时静止 */
  scene?: ReactNode
}

/** 右下角的附属动作（试听、预览）。点它不等于选中 */
export interface OptionTileAction {
  icon: ReactNode
  /** 哪一张的动作正在进行中；没有就是 null */
  activeValue: string | null
  /** 进行中时进度线走多久（秒）；不给就不画进度线 */
  progressSec?: number
  label: (o: OptionTile) => string
  activeLabel: (o: OptionTile) => string
  onTrigger: (value: string) => void
}

export interface OptionTilesProps {
  options: readonly OptionTile[]
  value: string | null
  onChange: (value: string) => void
  /** figure（默认）：每张一个探出上沿的形象。preview（v1.3）：每张一块这一项自己的预览（选项带 preview），没有形象、没有背光，
   *  永远是网格（窄了叠成一列，不退回成行），底色中性。外观页的主题 / 对话字号 / 卡片大小 / 额度显示用它。
   *  stage（v1.12）：形象不探出上沿，站在瓷片上半部的一块舞台里（聚光取这张的色相，背景可画 scene）；瓷片本身中性底、不染色、不背光；
   *  排法和 figure 一样（缺图 / 放不下就成行，成行不画舞台）。权限档用它 */
  variant?: PickVariant
  /** follow（默认）：方向键移动即选中。manual：方向键只挪焦点，空格才选 —— 给一选就有动静的选择用 */
  activation?: PickActivation
  /** neutral（默认，对话里）/ tinted（设置页：每张卡带一层很淡的主色）。tinted 只在有形象的网格里生效，成行一律中性底 */
  tone?: 'neutral' | 'tinted'
  /** 形象是哑光黑身体（团子）时开：暗色的瓷片底也很暗，身体对底只有约 1.1:1、轮廓糊成一团（2026-11-19 真界面量过），
   *  所以形象外面多一圈跟这张瓷片同色相的背光。只在有形象的网格里有；亮色下令牌里的透明度是 0（黑身体对浅底本来就有约 10:1）。
   *  提示音那四张是自带明暗的 3D 物件，不开 */
  figureGlow?: boolean
  action?: OptionTileAction
  /** Optional copy-out drag; selection, arrow keys and activation remain the caller’s existing choice. */
  drag?: { start: (value: string, event: DragEvent<HTMLButtonElement>) => void; end: () => void }
  disabled?: boolean
  ariaLabel?: string
  ariaLabelledBy?: string
  className?: string
  /** 落在单选组上的 data-* 钩子（验收脚本认它，不认样式类名） */
  hook?: Record<string, string>
}

/** 自己量自己所在容器放得下几张：最小宽与间距读样式表里的令牌，规则只有 optionTilesModel 那一份 */
function measureFits(el: HTMLElement): number {
  const cs = getComputedStyle(el)
  return pickFits(el.clientWidth, parseFloat(cs.getPropertyValue('--pick-min')), parseFloat(cs.getPropertyValue('--pick-gap')) || 0)
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

export function OptionTiles({ options, value, onChange, variant = 'figure', activation = 'follow', tone = 'neutral', figureGlow, action, drag, disabled, ariaLabel, ariaLabelledBy, className, hook }: OptionTilesProps): JSX.Element {
  // 0 = 还没量到：先按成行画，量到了再换网格，不闪一下溢出的网格
  const [fits, setFits] = useState(0)
  const [focus, setFocus] = useState<string | null>(null)
  // 刚被选中、形象正在弹的那张。flip：弹到一半又点了同一张时换一个类名（= 换一个动画名），动画才会从头再来
  const [pop, setPop] = useState<{ value: string; flip: boolean } | null>(null)
  const group = useRef<HTMLDivElement | null>(null)
  const mains = useRef(new Map<string, HTMLButtonElement>())
  // 名字 / 标记 / 说明各自的 id：单选项的可访问名字只取「名字 + 标记」，说明做成描述（见下面 button 的 aria-labelledby / aria-describedby）
  const uid = useId()

  useLayoutEffect(() => {
    const el = group.current
    if (!el) return
    const sync = (): void => setFits(measureFits(el))
    sync()
    const ro = new ResizeObserver(sync)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const preview = variant === 'preview'
  const { layout, cols } = pickLayout(options, fits, variant)
  // 只有网格才画形象：网格本身就要求整组都有图（pickLayout），成行时一张都不画。预览形态没有形象（画的是 preview）
  const showFigures = layout === 'grid' && !preview
  // 舞台形态只在网格里成立：成行时和形象形态一样，一张图都不画，也就没有舞台
  const staged = variant === 'stage' && showFigures
  const shade = tone === 'tinted' && showFigures && !staged ? 'tinted' : 'neutral'
  // 舞台上的一次性动效（形象弹一下、氛围那一幕）比形象形态的弹一下长：等舞台里最后一段播完再清「刚选中」，
  // 不然先播完的那段一清标记，还没播完的氛围会被当场掐断、跳到终态
  const settle = (e: AnimationEvent<HTMLElement>): void => {
    if (e.currentTarget.getAnimations?.({ subtree: true }).some((a) => a.playState !== 'finished' && a.playState !== 'idle')) return
    setPop(null)
  }
  const tab = pickTabStop(options, value, focus, activation)

  const select = (v: string): void => {
    // 系统开了减弱动态效果：不弹，也就不记「刚选中」——那时动画是 none，没有动画结束事件来清这个标记。预览形态没有形象，也不记
    if (!preview && !prefersReducedMotion()) setPop((cur) => ({ value: v, flip: cur?.value === v ? !cur.flip : false }))
    onChange(v)
  }
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, o: OptionTile): void => {
    const plan = pickKeyPlan(e, activation, !!action)
    if (plan === 'none' || disabled) return
    // 接住按键：方向键不让页面跟着滚，空格 / 回车不再合成一次点击
    e.preventDefault()
    e.stopPropagation()
    if (plan === 'move' || plan === 'moveSelect') {
      const next = pickMove(options, o.value, e.key, cols)
      if (!next) return
      setFocus(next)
      mains.current.get(next)?.focus()
      if (plan === 'moveSelect') select(next)
    } else if (o.disabled) {
      return
    } else if (plan === 'select') select(o.value)
    else if (plan === 'action') action?.onTrigger(o.value)
  }

  return (
    <div
      ref={group}
      className={`ui-pick-group ui-pick-group--${shade}${preview ? ' ui-pick-group--preview' : ''}${staged ? ' ui-pick-group--stage' : ''}${className ? ` ${className}` : ''}`}
      role="radiogroup"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-disabled={disabled || undefined}
      data-layout={layout}
      data-cols={cols}
      // 样式据这两个事实排版：有附属键 → 标记与说明让出右下角；没有 → 用满宽。有说明 → 成行时本体要能换行
      data-has-act={action ? '' : undefined}
      data-has-desc={options.some((o) => o.desc) ? '' : undefined}
      // 背光只跟着探出的形象走：成行不画形象，也就不带这个标记；舞台形态的形象站在舞台的聚光里，不要背光
      data-fig-glow={figureGlow && showFigures && !staged ? '' : undefined}
      style={{ '--_cols': cols } as CSSProperties}
      {...hook}
    >
      {options.map((o, index) => {
        const off = !!(disabled || o.disabled)
        const busy = action?.activeValue === o.value
        const stop = tab === o.value ? 0 : -1
        const nameId = `${uid}-n${index}`
        const tagId = `${uid}-t${index}`
        const descId = `${uid}-d${index}`
        return (
          <div key={o.value} className="ui-pick" data-pick={o.value} style={o.hue === undefined ? undefined : ({ '--_hue': o.hue } as CSSProperties)}>
            <button
              type="button"
              ref={(el) => { if (el) mains.current.set(o.value, el); else mains.current.delete(o.value) }}
              className="ui-pick-main"
              role="radio"
              aria-checked={value === o.value}
              // 自己报「第几项 / 共几项」：单选组里还夹着附属动作按钮，不能指望读屏自己数对
              aria-posinset={index + 1}
              aria-setsize={options.length}
              // 名字 = 名字 + 标记；说明做成描述。不这样的话名字取自按钮里的全部文字（连说明一起），
              // 而 title（名字 + 说明）又会被当成描述，读屏把说明念两遍
              aria-labelledby={o.tag ? `${nameId} ${tagId}` : nameId}
              aria-describedby={o.desc ? descId : undefined}
              disabled={off}
              draggable={drag&&!off?true:undefined}
              onDragStart={drag&&!off?e=>drag.start(o.value,e):undefined}
              onDragEnd={drag?.end}
              tabIndex={stop}
              title={o.desc ? `${o.label}\n${o.desc}` : o.label}
              onClick={() => { if (off) return; setFocus(o.value); select(o.value) }}
              onFocus={() => setFocus(o.value)}
              onKeyDown={(e) => onKey(e, o)}
              onKeyUp={(e) => { if (e.key === ' ') e.preventDefault() }}
            >
              {/* 预览形态：这一项自己的样子画在名字上面。放在本体里，整张卡都点得动；对读屏隐藏（名字由 aria-labelledby 指到下面的名字） */}
              {preview && <span className="ui-pick-preview" aria-hidden="true">{o.preview}</span>}
              {/* 舞台形态：形象站在上半部的舞台里，背后是这一项的氛围。同样画在本体里、对读屏隐藏。
                  data-pop 只在刚被选中时有：氛围那一幕和形象的弹一下都挂在它上面，平时静止 */}
              {staged && (
                <span className="ui-pick-stage" aria-hidden="true" data-pop={pop?.value === o.value ? (pop.flip ? 'b' : 'a') : undefined} onAnimationEnd={settle}>
                  {o.scene && <span className="ui-pick-scene">{o.scene}</span>}
                  <img className={`ui-pick-fig${pop?.value === o.value ? (pop.flip ? ' is-pop-b' : ' is-pop') : ''}`} src={o.figure ?? undefined} alt="" draggable={false} />
                </span>
              )}
              <span id={nameId} className="ui-pick-name">
                {o.mark === 'warn' && <SemanticIcon kind="warning" size={14} className="ui-pick-mark" />}
                {o.label}
              </span>
              {o.tag && <span id={tagId} className="ui-pick-tag">{o.tag}</span>}
              {o.desc && <span id={descId} className="ui-pick-desc">{o.desc}</span>}
            </button>
            {showFigures && !staged && (
              <img
                className={`ui-pick-fig${pop?.value === o.value ? (pop.flip ? ' is-pop-b' : ' is-pop') : ''}`}
                src={o.figure ?? undefined}
                alt=""
                aria-hidden="true"
                draggable={false}
                onAnimationEnd={() => setPop(null)}
              />
            )}
            <CheckIcon className="ui-pick-ck" size={14} aria-hidden="true" />
            {action && (
              <button
                type="button"
                className="ui-pick-act"
                data-pick-act=""
                aria-pressed={busy}
                // 名字不随状态变：状态由 aria-pressed 说，名字再跟着变，读屏会把「进行中」念两遍。怎么停写在悬停提示里
                aria-label={action.label(o)}
                title={busy ? action.activeLabel(o) : action.label(o)}
                disabled={off}
                tabIndex={stop}
                style={busy && action.progressSec ? ({ '--_dur': `${action.progressSec}s` } as CSSProperties) : undefined}
                onClick={() => { if (off) return; setFocus(o.value); action.onTrigger(o.value) }}
              >
                <span className="ui-pick-act-ic">{action.icon}</span>
                <span className="ui-pick-bars" aria-hidden="true"><i /><i /><i /></span>
                {busy && action.progressSec ? <span className="ui-pick-prog" aria-hidden="true" /> : null}
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}
