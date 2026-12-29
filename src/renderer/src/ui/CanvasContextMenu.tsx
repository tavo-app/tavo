// 通用右键菜单 / 弹出菜单。**不只是画布在用** —— agentChat、workspace、terminal、
// gantt、files、git 六个 feature 都依赖它，所以 2026-08-31 从 features/canvas/ 搬到了这里。
//
// ── 两个「看着该改、其实不能改」的地方 ───────────────────────────────
//
// 1. **名字还带 Canvas 前缀是故意的。** 组件名、类型名一起改要动 18 个文件的标识符，
//    收益只有命名整洁；而下面第 2 条那个类名无论如何都改不掉，改了组件名反而更割裂。
//
// 2. **CSS 类名 `.canvas-ctxmenu` 绝对不能改，样式也还留在 features/canvas/canvas.css。**
//    那个类名不只是样式选择器，有四处代码按它做**逻辑判断**：
//      · features/canvas/menuOwnership.ts 的 OVERLAY_SELECTOR（判右键落在哪一层）
//      · features/canvas/CanvasDrawer.tsx    （点击外部关闭时的排除项）
//      · features/canvas/CanvasWikiDrawer.tsx（同上）
//      · features/canvas/menuOwnership.test.ts
//    改名后右键会弹错菜单、点菜单会把抽屉关掉，而 menuOwnership.test.ts 开篇就写着
//    「它的坏法是静默的」—— 只有那一条测试会喊，别的地方一声不吭。
//    样式能留在 canvas.css 是因为 App.tsx 顶层无条件 import CanvasStage，
//    而 CanvasStage 无条件 import canvas.css，所以这份样式总是加载。
//    要把样式也搬走，见 docs/CanvasContextMenu重构排期-2026-08-31.md 的第 2 步。
//
// 菜单项由调用方构造（画布侧见 features/canvas/stageMenu.ts）。
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CtxScrollRail } from './CtxScrollRail'
import { useExitGhost } from './exitGhost.ts'
import { menuNavTarget } from './focusNav.ts'
import { PlusIcon } from './Icons'
import { settledRect } from './popOrigin.ts'
import { popFrom } from './popOriginModel.ts'

import { fuzzyPick } from './fuzzy'
import { useT } from '../i18n.ts'
import { isCommitEnter, isImeComposing } from './imeEnter.ts'
import { liveSubItems, sameSubParent, subOwnerOf } from './menuSubOwner.ts'
import './cctxMeta.css'

export interface CanvasMenuItem {
  label: string
  /** 标签下面的第二行说明（小一号、`--t-3`），如插件徽标菜单「关闭面板 / 插件仍接着、工具照常可用…」。给了它这一行就是两行高 */
  desc?: string
  danger?: boolean
  /** 危险动作仍按危险动作处理，但在克制的菜单里不使用警示红底。 */
  quietDanger?: boolean
  kbd?: string
  /** 右侧灰字补充说明（如「当前」） */
  hint?: string
  /** 右侧的状态 icon。和 hint 二选一——两个都给时 icon 优先。 */
  icon?: JSX.Element
  /** 标签右边、kbd / icon / hint 左边的补充信息：等宽灰字（P2c-1 任务 8，如项目菜单对话子菜单里的模型名）。
   *  可以和 icon 并存（不参与上面那条「hint / icon 二选一」）；空串 / 不给 = 不画。样式在 cctxMeta.css */
  meta?: ReactNode
  /** 标签左侧的动作图标；独立于右侧 hint/icon。放「状态格 + 头像」这种组合件时外面包一层 `.cctx-lead`，左侧格子随内容放宽（cctxMeta.css） */
  leadingIcon?: JSX.Element
  /** 分隔线：忽略其余字段 */
  sep?: boolean
  disabled?: boolean
  /** 二级菜单。**给了它就忽略 onClick** —— 一个既能点又能展开的条目，
   *  点下去到底是执行还是展开，用户没法从外观判断。
   *  鼠标悬停打开；键盘走到这一行按 Enter / 空格 / → 打开并进到第一项，← / Esc 回来（2026-12-10）。 */
  sub?: CanvasMenuItem[]
  /** 悬停子菜单（2026-11-23，双击项目菜单里 hover 一个项目出它的 AI 对话）。
   *  **和 `sub` 的区别就是这一行仍然能点**：点行本身照旧执行 onClick 并关菜单，子菜单只在悬停时出现。
   *  所以：不画箭头（行右侧留给状态 icon）、不抑制 onClick —— 上面 `sub` 那条担心的「点下去到底是执行还是展开」，
   *  在这里的答案固定是「执行」，展开只靠悬停。不要和 `sub` 同时给。
   *  **想让它在菜单刷新（状态变了、items 重建）后仍跟着更新，要给 `testId`** —— 展开着的子菜单靠它认出自己是哪一行。 */
  hoverSub?: CanvasMenuItem[]
  /** 折叠组（只在子菜单里有意义）：这一行是个折叠头，点它展开 / 收起 `fold` 里的条目，
   *  **不执行 onClick、也不关菜单**；默认收起，换一个父项再 hover 回来也是收起的。
   *  头上可以给 `icon`（如「里面有跑完没看的」的提示），折叠头自己的箭头画在最右。 */
  fold?: CanvasMenuItem[]
  /** 搜索时**不参与筛选，永远显示**。给「添加项目文件夹…」这类
   *  「不是候选项、是出口」的条目用 —— 搜不到东西时它反而最该在 */
  keep?: boolean
  /** 分组标题行（如搜索结果里的空间名）：只是一行小字，不能点、回车也不会选它 */
  group?: boolean
  action?: { label: string; onClick: () => void; icon?: ReactNode; tip?: string }
  /** 淡化显示（标签用 `--t-3`），如项目不在画布上；点击行为不变 */
  dim?: boolean
  /** 勾选项（开 / 关）：只管读屏（menuitemcheckbox + aria-checked），对勾自己放（leadingIcon，或像 agent 下拉的当前那家放进 meta）；不给 = 普通条目。
   *  **菜单要给 `role` 才落成 menuitemcheckbox**（不给 role 的旧菜单条目没有 role）；子菜单跟着根菜单的 role 走 */
  checked?: boolean
  /** 悬停提示（`data-tip`） */
  tip?: string
  /** 验收脚本定位用（`data-testid`），不影响外观。**也兼作展开中子菜单认父项的身份**（`ui/menuSubOwner.ts`）：带它的 `sub` / `hoverSub`
   *  父项，子菜单开着时按它从最新的 items 里重取内容，鼠标回到同一父项也按它认。所以**同一个菜单内必须唯一**——重复了第二行的子菜单会画成
   *  第一行的；`subOwnerOf` 查到重复会在控制台警告并让那一行退回拍快照 */
  testId?: string
  onClick: () => void
}

/** 菜单左侧的分类栏（双击画布的项目菜单按空间分类，2026-10-05）。
 *  只是「换一批 items 看」：点分类由调用方换 items，菜单不关。 */
export interface MenuRail {
  /** dot：这个分类里有等你处理的（审批 / 完成），颜色同标题栏状态胶囊 */
  items: { id: string; label: string; count: number; dot?: 'approval' | 'done' }[]
  active: string
  onPick: (id: string) => void
  /** 分类栏最下面的「新建」：点了原地变输入框，回车交给 submit。
   *  submit 返回报错文案（如重名）或 null（成功，调用方负责切到新分类） */
  create?: { label: string; placeholder: string; submit: (name: string) => Promise<string | null> }
}

/** 菜单顶部那一条。**只在需要时给** —— 大多数右键菜单不该有搜索框。 */
export interface MenuHeader {
  placeholder: string
  /** 右边那排图标按钮（如排序方式）。当前档位用 `active` 标出来 */
  actions?: { icon: JSX.Element; tip: string; active?: boolean; onClick: () => void }[]
}

/** 菜单摆在哪。`flipY`：从按钮往下弹、下面放不下时翻到按钮上面，底边贴这个 y（见 useMenuAnchor）；在鼠标处弹的右键菜单不给 */
export type MenuPoint = { x: number; y: number; flipY?: number }

/** 从一颗按钮往下弹的菜单的锚点：顶边在按钮下边 `gap` 处，翻上去时底边在按钮上边同样 `gap` 处 */
export function menuBelow(el: Element, gap = 4): MenuPoint {
  const r = el.getBoundingClientRect()
  return { x: r.left, y: r.bottom + gap, flipY: r.top - gap }
}

/**
 * 把浮层夹回可视区：靠窗口右/下缘弹出时不被裁掉。
 * 实测尺寸而非估算——菜单项数不定，估出来的高度对不上。
 *
 * **尺寸要持续跟，不能只量一次。** 浮层的内容常常是异步来的：文件选择器要等 IPC
 * 读完目录才知道自己多高，只在挂载时量一次的话，量到的是「空列表」那一瞬的小尺寸，
 * 等文件填进来面板长高，位置却还停在按小尺寸算的地方，底部就捅出窗口了
 * （Frame 内双击出的插入文件选择器实测如此）。所以挂一个 ResizeObserver，
 * 尺寸一变就重新夹一次。改的是 left/top，不影响自身尺寸，不会自激。
 */
export function useMenuAnchor(
  x: number,
  y: number,
  ref: React.RefObject<HTMLElement>,
  deps: unknown[] = [],
  /** 往上弹：y 是浮层**底边**要贴的位置（锚点在视口下半部时用，如输入框上方的插件徽标菜单）；量到真实高度再减，越界照样夹回 */
  upward = false,
  /** 子菜单用：右边放不下时翻到父菜单左边，右边缘贴这个 x。不传 = 只夹回可视区（那样贴着窗口右边的菜单，子菜单会盖住父菜单的条目） */
  flipX?: number,
  /** 从按钮往下弹时用：下面放不下、上面放得下就翻上去，底边贴这个 y。不传 = 只往上夹回可视区（那样靠近窗口底边的菜单会盖住自己的按钮，
   *  再点一下想收起来，点到的却是某个条目）。翻上去之后内容变短也不跳回下面——开着的菜单换边，鼠标底下的条目就换了 */
  flipY?: number
): { x: number; y: number } | null {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const flippedAt = useRef<number | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    const place = (): void => {
      const w = el?.offsetWidth ?? 190
      const h = el?.offsetHeight ?? 200
      const flip = flipX !== undefined && x + w > window.innerWidth - 8 && flipX - w >= 8
      const above = flipY !== undefined && flipY - h >= 8 && (flippedAt.current === flipY || y + h > window.innerHeight - 8)
      flippedAt.current = above ? flipY : null
      const top = above ? flipY - h : upward ? y - h : y
      setPos({
        x: flip ? flipX - w : Math.max(8, Math.min(x, window.innerWidth - w - 8)),
        y: Math.max(8, Math.min(top, window.innerHeight - h - 8))
      })
    }
    place()
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(place)
    ro.observe(el)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [x, y, upward, flipY, ...deps])
  return pos
}

/** 点浮层外 / 窗口失焦 / Esc → 关闭。
 *  `capture`：在捕获阶段听「点外面」，ui/Menu.tsx 用。默认在冒泡阶段听，落在自己截住按下的地方（对话右侧的工作栏、弹窗的遮罩）就听不到，
 *  菜单收不起来、还能同时开出两个；捕获阶段会先听到菜单自己里面的点击，按落点放过 */
export function useDismiss(onClose: () => void, escape = true, capture = false): void {
  useEffect(() => {
    const close = (): void => onClose()
    const onDown = (e: MouseEvent): void => {
      if (capture && (e.target as Element | null)?.closest?.('.canvas-ctxmenu')) return
      onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      // 带 data-esc-local 的输入框自己处理 Esc（如分类栏里的新建：Esc 只取消输入，不关整个菜单）
      if (e.key === 'Escape' && (e.target as HTMLElement | null)?.closest?.('[data-esc-local]')) return
      if (escape && e.key === 'Escape' && !isImeComposing(e)) onClose() // 组字时的 Esc 是取消拼音，不关菜单
    }
    window.addEventListener('mousedown', onDown, capture)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onDown, capture)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [onClose, escape, capture])
}

/** 一行菜单项。一级和二级共用 —— 两份实现迟早分叉，而分叉的那半没人测。 */
function Row({
  it,
  onPick,
  onHover,
  onClose,
  itemRole,
  foldOpen,
  nested,
  subOpen,
  expanded,
  onSubKey
}: {
  it: CanvasMenuItem
  /** 给了就写到条目按钮的 role（如菜单 role="menu" 时传 "menuitem"）；默认不写，旧调用方不变 */
  itemRole?: string
  onPick: () => void
  onHover: (e: React.MouseEvent<HTMLElement>) => void
  onClose?: () => void
  /** 折叠头才传：展开了没有（`it.fold` 有值时由调用方给，决定箭头朝向 + aria-expanded） */
  foldOpen?: boolean
  /** 折叠组里展开出来的条目：缩进一档，看得出它们属于上面那个头 */
  nested?: boolean
  /** 这一行的子菜单正开着、鼠标或焦点已经移进去了：这一行要保持悬停态，否则看起来像「没选中任何东西」 */
  subOpen?: boolean
  /** 只给带 `sub` 的行：它的子菜单此刻开着没有（读屏念展开 / 收起） */
  expanded?: boolean
  /** 只给带 `sub` 的行：用键盘打开它的子菜单 */
  onSubKey?: (row: HTMLElement) => void
}): JSX.Element {
  if (it.group) return <div className="cctx-group">{it.label}</div>
  return (
    <button
      className={`cctx-item${it.danger ? ' danger' : ''}${it.quietDanger ? ' quiet-danger' : ''}${it.sub ? ' has-sub' : ''}${it.fold ? ' has-fold' : ''}${it.fold && foldOpen ? ' is-open' : ''}${nested ? ' is-nested' : ''}${subOpen ? ' is-subopen' : ''}${it.dim ? ' is-dim' : ''}`}
      aria-haspopup={it.sub ? 'menu' : undefined}
      aria-expanded={it.fold ? !!foldOpen : it.sub ? !!expanded : undefined}
      data-tip={it.tip}
      disabled={it.disabled}
      type="button"
      role={it.checked !== undefined && itemRole === 'menuitem' ? 'menuitemcheckbox' : itemRole}
      aria-checked={it.checked !== undefined && itemRole === 'menuitem' ? it.checked : undefined}
      data-testid={it.testId}
      onMouseEnter={onHover}
      // **有子菜单的条目点了不执行也不关闭**：它没有「执行」语义，
      // 点一下就把菜单关掉的话，用户会以为自己误触了什么。键盘的 Enter / 空格（也是 click，但 detail 为 0）和 → 才打开它：
      // 鼠标那条路悬停时已经开了
      onClick={it.sub ? (e) => { if (e.detail === 0) onSubKey?.(e.currentTarget) } : onPick}
      onKeyDown={it.sub && onSubKey ? (e) => { if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); onSubKey(e.currentTarget) } } : undefined}
    >
      {it.leadingIcon && <span className="cctx-leading">{it.leadingIcon}</span>}
      {it.desc ? (
        // 两行：标签 + 说明。外面包一层纵向容器，占住原来 .cctx-label 的伸缩位
        <span className="cctx-text">
          <span className="cctx-label">{it.label}</span>
          <span className="cctx-desc">{it.desc}</span>
        </span>
      ) : (
        <span className="cctx-label">{it.label}</span>
      )}
      {it.meta ? <span className="cctx-meta">{it.meta}</span> : null}
      {it.kbd && <span className="cctx-kbd">{it.kbd}</span>}
      {it.icon ?? (it.hint ? <span className="cctx-hint">{it.hint}</span> : null)}
      {it.action && (
        // 嵌在行按钮里的是 span 不是 button（button 套 button 不合法）；键盘照样能点
        <span
          className={`cctx-row-act${it.action.icon ? ' is-icon' : ''}`}
          role="button"
          tabIndex={0}
          aria-label={it.action.icon ? it.action.label : undefined}
          data-tip={it.action.icon ? (it.action.tip ?? it.action.label) : undefined}
          onClick={(e) => {
            e.stopPropagation()
            it.action!.onClick()
            onClose?.()
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return  // ime-allow: 菜单项（按钮）的键盘激活
            e.preventDefault()
            e.stopPropagation()
            it.action!.onClick()
            onClose?.()
          }}
        >
          {it.action.icon ?? it.action.label}
        </span>
      )}
      {it.sub && <span className="cctx-arrow">›</span>}
      {it.fold && <span className="cctx-arrow cctx-fold-arrow">›</span>}
    </button>
  )
}

/** 子菜单里能走到的行 */
const SUB_ROWS = '.cctx-item:not(:disabled)'

export function CanvasContextMenu({
  x,
  y,
  flipY,
  items,
  header,
  rail,
  searchAll,
  fab,
  keepFocus,
  upward,
  role,
  ariaLabel,
  rootRef,
  dismissEscape = true,
  dismissCapture = false,
  portalAttrs,
  onClose
}: {
  x: number
  /** 默认是菜单顶边；upward 时是菜单底边 */
  y: number
  /** 从按钮往下弹的菜单给（锚点用 menuBelow 算）：下面放不下就翻到按钮上面，见 useMenuAnchor */
  flipY?: number
  items: CanvasMenuItem[]
  header?: MenuHeader
  /** 左侧分类栏。给了它，菜单变成「分类 + 列表」两栏、高度固定 */
  rail?: MenuRail
  /** 搜索时用它出结果（跨分类搜），不给就只在 items 里搜 */
  searchAll?: (q: string) => CanvasMenuItem[]
  /** 永远悬浮在右下角的加号（不随列表滚走、不参与搜索），hover 才说它是干什么的 */
  fab?: { tip: string; onClick: () => void }
  /** 点菜单项不抢走原来那个元素的焦点：输入框右键菜单要对那个输入框里的选区动手，
   *  按钮一接过焦点，输入框就失焦了（行内改名框还会在失焦时直接提交）。默认关，别的菜单不受影响 */
  keepFocus?: boolean
  /** 往上弹（锚点在视口下半部时由调用方判断后传）：菜单底边贴 y，见 useMenuAnchor */
  upward?: boolean
  /** 无障碍：给了 role（如 "menu"）就写到菜单容器上，条目随之为 menuitem；ariaLabel 是菜单的读屏名。都不给 = 旧行为 */
  role?: 'menu'
  ariaLabel?: string
  /** Menu 原语获取本实例的 portal 根，避免全局 querySelector 命中别人的菜单。旧调用方不传不变。 */
  rootRef?: (el: HTMLDivElement | null) => void
  /** 默认仍由 useDismiss 关 Esc；Menu 自管分层键盘时关闭这一路，避免同一次按键关闭两次。 */
  dismissEscape?: boolean
  /** 「点外面」在捕获阶段听（useDismiss 的 capture），Menu 用；旧调用方不变 */
  dismissCapture?: boolean
  /** 新原语的快照/归属 data 钩子，含独立 portal 的子菜单。旧调用方缺省不变。 */
  portalAttrs?: Record<string, string>
  onClose: () => void
}): JSX.Element {
  const t = useT()
  useDismiss(onClose, dismissEscape, dismissCapture)
  const ref = useRef<HTMLDivElement | null>(null)
  const bindRoot = useCallback((el: HTMLDivElement | null): void => { ref.current = el; rootRef?.(el) }, [rootRef])
  const listRef = useRef<HTMLDivElement>(null)
  /** 分类栏里的新建：null = 没在输入；字符串 = 正在输入的名字 */
  const [naming, setNaming] = useState<string | null>(null)
  const [nameErr, setNameErr] = useState<string | null>(null)
  const [nameBusy, setNameBusy] = useState(false)
  /** 展开着的二级菜单：哪一条 + 画在哪。**同一时刻只有一个** ——
   *  鼠标移到别的条目上就换，移到没有子菜单的条目上就收。
   *
   *  **必须记坐标、单独 portal 出去**：父菜单有 `overflow-y: auto`
   *  （状态列多了要能滚），子菜单当子元素会被那个滚动容器直接裁掉。 */
  const [q, setQ] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  // **`autoFocus` 在这儿不管用**：菜单是 portal 出去的，而打开它的那一下
  // （双击画布）之后，画布自己会把焦点抢回去 —— 实测打开菜单直接打字
  // 一个字都进不去，得先点一下输入框。排到下一帧再抢回来。
  useEffect(() => {
    if (!header) return
    const r = requestAnimationFrame(() => inputRef.current?.focus())
    return () => cancelAnimationFrame(r)
  }, [header])
  // 搜出来的结果 + 永远保留的出口项。**分隔线在筛选后原样保留会留下
  // 一堆孤零零的横线**，所以搜索时把它们去掉
  const shown = q.trim() && searchAll
    ? [...searchAll(q.trim()), ...items.filter((i) => i.keep)]
    : q.trim()
    ? [
        ...fuzzyPick(
          items.filter((i) => !i.sep && !i.keep),
          q,
          (i) => i.label
        ),
        ...items.filter((i) => i.keep)
      ]
    : items
  // 搜出来的条数会变，菜单高度跟着变 —— 夹回可视区的计算要跟着 q 重跑
  const pos = useMenuAnchor(x, y, ref, [items.length, q], upward === true, undefined, flipY)
  // owner：子菜单是哪一行开的（靠 testId 认，`sub` / `hoverSub` 都记）。有 owner 的子菜单内容每次渲染都从最新的 items 里重新取 ——
  // 菜单会随状态刷新而重建 items（项目菜单里对话从在跑变成跑完、助理「用哪个 AI」的状态字查回来、「模型」清单读完），
  // 不重取的话展开着的子菜单会停在旧状态上。没给 testId 的父项照旧拍快照。判据在 menuSubOwner.ts（P2c-1 任务 15 修正第 2 轮）
  const [sub, setSub] = useState<{ items: CanvasMenuItem[]; x: number; y: number; flipX: number; from: string; owner?: string; keyed?: boolean } | null>(null)
  /** 子菜单里哪些折叠组是展开的（按它在子菜单里的下标记）。换一个父项就清空 —— 折叠组默认收起 */
  const [foldOpen, setFoldOpen] = useState<Record<number, boolean>>({})
  const subItems = liveSubItems(shown, sub)
  const subRef = useRef<HTMLDivElement>(null)
  // 入场：菜单和子菜单各自走弹层动效契约（data-pop），从鼠标那里长出来（ui/popOrigin.ts）；沿边滚动条等菜单停稳了才淡入，不跟着缩放（base.css .cctx-rail）。
  // 退场：菜单 + 它的沿边滚动条 + 子菜单打包成一组，在原位放大渐隐（ui/exitGhost.ts，规格见 15a「弹层动效契约」）。
  // 滚动条是兄弟节点、没有 ref：按「几何与菜单外框一致」认领，免得抓到别的菜单的。
  useExitGhost(() => {
    const m = ref.current
    if (!m) return []
    const mr = m.getBoundingClientRect()
    const rails = [...document.querySelectorAll<SVGElement>('.cctx-rail')].filter((r) => {
      const b = r.getBoundingClientRect()
      return Math.abs(b.left - mr.left) < 3 && Math.abs(b.top - mr.top) < 3 && Math.abs(b.width - mr.width) < 3 && Math.abs(b.height - mr.height) < 3
    }) as unknown as HTMLElement[]
    return [m, ...rails, subRef.current]
  })
  const subPos = useMenuAnchor(sub?.x ?? 0, sub?.y ?? 0, subRef, [subItems?.length, sub?.x, sub?.y, Object.keys(foldOpen).length], false, sub?.flipX)

  const openAt = (it: CanvasMenuItem, list: CanvasMenuItem[], row: HTMLElement, keyed: boolean): void => {
    const r = settledRect(row) // 菜单一出来鼠标就在行上了：这时它还在放大，要的是这一行停稳后的位置
    setFoldOpen({})
    // 贴着父项右边缘弹出；右边放不下就翻到父项左边（菜单贴着窗口右边时，如助理面板头部「⋯」），上下越界由 useMenuAnchor 夹回来
    setSub({ ...(keyed ? { keyed } : {}), items: list, x: r.right - 4, y: r.top - 5, flipX: r.left + 4, from: popFrom(r), owner: subOwnerOf(it, shown) })
  }
  const open = (it: CanvasMenuItem) => (e: React.MouseEvent<HTMLElement>) => {
    const list = it.sub ?? it.hoverSub
    if (!list) return setSub(null)
    // 鼠标从子菜单回到同一个父项：别重新定位、别把展开的折叠组收回去
    if (sameSubParent(sub, it, list)) return
    openAt(it, list, e.currentTarget, false)
  }

  // ── 子菜单的键盘（2026-12-10）：只在用键盘打开时接管（`keyed`）。鼠标打开的照旧不碰焦点、Esc 照旧关整个菜单 ──
  /** 用键盘打开子菜单的那一行：← / Esc 把焦点还给它 */
  const subRow = useRef<HTMLElement | null>(null)
  const openByKey = (it: CanvasMenuItem) => (row: HTMLElement): void => {
    if (!it.sub) return
    subRow.current = row
    openAt(it, it.sub, row, true)
  }
  const subKeyed = !!sub?.keyed
  const subPlaced = !!subPos
  useLayoutEffect(() => {
    // 量好位置之前子菜单是 visibility: hidden，接不住焦点
    if (subKeyed && subPlaced) subRef.current?.querySelector<HTMLElement>(SUB_ROWS)?.focus({ preventScroll: true })
  }, [sub, subKeyed, subPlaced])
  useEffect(() => {
    if (!subKeyed) return
    // 挂在 window 捕获阶段，同 Menu：菜单外面的快捷键（画布的 Esc 等）不该跟着动。焦点不在子菜单里就不管
    const onKey = (e: KeyboardEvent): void => {
      const el = subRef.current
      if (!el?.contains(document.activeElement) || isImeComposing(e)) return
      const back = e.key === 'ArrowLeft' || e.key === 'Escape'
      const rows = [...el.querySelectorAll<HTMLElement>(SUB_ROWS)]
      const to = back ? null : menuNavTarget(e.key, rows.indexOf(document.activeElement as HTMLElement), rows.length)
      if (!back && to === null) return
      e.preventDefault()
      e.stopPropagation()
      if (to !== null) return rows[to]?.focus({ preventScroll: true })
      subRow.current?.focus({ preventScroll: true })
      setSub(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [subKeyed])

  const rows = (
    <>
      {shown.length === 0 && <div className="cctx-none">{t('dialogs.ctx.noMatch')}</div>}
      {shown.map((it, i) =>
        it.sep ? (
          <div key={i} className="cctx-sep" />
        ) : (
          <Row
            key={i}
            it={it}
            itemRole={role ? 'menuitem' : undefined}
            onHover={open(it)}
            subOpen={!!(it.hoverSub && it.testId && sub?.owner === it.testId) || !!(it.sub && subKeyed && sameSubParent(sub, it, it.sub))}
            expanded={!!it.sub && sameSubParent(sub, it, it.sub)}
            onSubKey={openByKey(it)}
            onClose={onClose}
            onPick={() => {
              it.onClick()
              onClose()
            }}
          />
        )
      )}
    </>
  )

  const fabEl = fab ? (
    <button
      type="button"
      className="cctx-fab"
      data-tip={fab.tip}
      aria-label={fab.tip}
      onClick={() => {
        fab.onClick()
        onClose()
      }}
    >
      <PlusIcon size={16} />
    </button>
  ) : null

  return createPortal(
    <>
      <div
        {...portalAttrs}
        ref={bindRoot}
        data-pop
        // 鼠标说不清时（网页里的右键由主进程转来、用键盘打开）从调用方给的这一点长出来
        data-pop-from={`${x} ${y}`}
        className={`canvas-ctxmenu${rail ? ' has-rail' : ''}${fab ? ' has-fab' : ''}`}
        role={role}
        aria-label={role ? ariaLabel : undefined}
        style={{ left: pos?.x ?? x, top: pos?.y ?? y, visibility: pos ? 'visible' : 'hidden' }}
        onMouseDown={(e) => {
          e.stopPropagation()
          if (keepFocus) e.preventDefault()
        }}
      >
        {header && (
          <div className="cctx-head">
            <input
              ref={inputRef}
              className="cctx-search"
              placeholder={header.placeholder}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              // 回车直接选中第一条 —— 打完字还要伸手去点，那这个框就只帮了一半
              onKeyDown={(e) => {
                // Tab / Shift+Tab 切分类（有分类栏时）；切了就清掉搜索，回到那个分类的列表
                if (e.key === 'Tab' && rail && rail.items.length > 1) {
                  e.preventDefault()
                  const i = rail.items.findIndex((r) => r.id === rail.active)
                  const n = rail.items.length
                  setQ('')
                  rail.onPick(rail.items[(i + (e.shiftKey ? -1 : 1) + n) % n].id)
                  return
                }
                if (!isCommitEnter(e)) return
                const first = shown.find((i) => !i.sep && !i.disabled && !i.sub && !i.group)
                if (first) {
                  first.onClick()
                  onClose()
                }
              }}
            />
            {header.actions?.map((a, i) => (
              <button
                key={i}
                className={`cctx-act${a.active ? ' on' : ''}`}
                data-tip={a.tip}
                onClick={a.onClick}
                type="button"
              >
                {a.icon}
              </button>
            ))}
          </div>
        )}
        {rail ? (
          // 两栏：左分类、右列表。**滚动的是右边那一栏**，不是整个菜单 ——
          // 整个菜单滚的话，分类栏会跟着项目一起滚走
          <div className="cctx-body">
            <div className="cctx-spaces" role="tablist">
              {rail.items.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  role="tab"
                  aria-selected={!q.trim() && r.id === rail.active}
                  className={`cctx-space${!q.trim() && r.id === rail.active ? ' on' : ''}`}
                  onClick={() => {
                    setQ('')
                    rail.onPick(r.id)
                    inputRef.current?.focus()
                  }}
                >
                  <span className="cctx-space-name">{r.label}</span>
                  {r.dot && <span className={`cctx-space-dot ${r.dot}`} />}
                  <span className="cctx-space-n">{r.count}</span>
                </button>
              ))}
              {rail.create &&
                (naming === null ? (
                  <button
                    type="button"
                    className="cctx-space cctx-space-new"
                    onClick={() => {
                      setNaming('')
                      setNameErr(null)
                    }}
                  >
                    {rail.create.label}
                  </button>
                ) : (
                  <div className="cctx-space-naming">
                    <input
                      autoFocus
                      data-esc-local
                      className="cctx-space-input"
                      placeholder={rail.create.placeholder}
                      value={naming}
                      onChange={(e) => {
                        setNaming(e.target.value)
                        setNameErr(null)
                      }}
                      onBlur={() => {
                        // 没写字就点走了 = 不建了；写了字的留着，免得误点一下前功尽弃
                        if (!naming.trim() && !nameBusy) setNaming(null)
                      }}
                      onKeyDown={async (e) => {
                        // 中文输入法选候选词时的回车 / Esc 不算（同空间列表那处）
                        if (isImeComposing(e)) return
                        if (e.key === 'Escape') {
                          e.preventDefault()
                          setNaming(null)
                          inputRef.current?.focus()
                          return
                        }
                        if (!isCommitEnter(e) || nameBusy || !rail.create) return
                        setNameBusy(true)
                        try {
                          const err = await rail.create.submit(naming)
                          if (err) setNameErr(err)
                          else {
                            setNaming(null)
                            setQ('')
                            inputRef.current?.focus()
                          }
                        } finally {
                          setNameBusy(false)
                        }
                      }}
                    />
                    {nameErr && <div className="cctx-space-err">{nameErr}</div>}
                  </div>
                ))}
            </div>
            <div className="cctx-list" ref={listRef}>
              {rows}
            </div>
            {/* 两栏时 body 高度固定、自己不滚 —— 直接贴它的右下角 */}
            {fabEl}
          </div>
        ) : (
          <>
            {rows}
            {/* 单栏时滚的是整个菜单：用一个零高度的 sticky 锚点贴在滚动区底边，
                按钮挂在锚点上，内容滚到哪它都在右下角、也不占一行 */}
            {fabEl && <div className="cctx-fab-anchor">{fabEl}</div>}
          </>
        )}
      </div>
      {/* 沿边滚动条。**兄弟节点，不放进菜单里** —— 菜单自己是滚动容器，
          放进去会跟着内容滚走（详见 CtxScrollRail 的注释）。
          有分类栏时滚的是右侧列表：外形仍沿整个菜单，进度读右栏 */}
      <CtxScrollRail host={ref} scroller={rail ? listRef : undefined} />
      {sub && (
        // 子菜单跟着根菜单的 role 走（P2c-1 任务 15）：给了 role，这里的条目也是 menuitem，`checked` 才落成 menuitemcheckbox + aria-checked
        // （助理「⋯ › 用哪个 AI」里当前那家的勾就在子菜单里）。不给 role 的旧调用方不变
        <div
          {...portalAttrs}
          ref={subRef}
          data-pop
          data-pop-from={sub.from}
          className="canvas-ctxmenu cctx-sub"
          role={role}
          // 用键盘进来的：Esc 归上面那个监听（先回父项），不许 useDismiss 先把整个菜单关了
          data-esc-local={subKeyed ? '' : undefined}
          style={{
            left: subPos?.x ?? sub.x,
            top: subPos?.y ?? sub.y,
            visibility: subPos ? 'visible' : 'hidden'
          }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {(subItems ?? sub.items).map((it, i) =>
            it.sep ? (
              <div key={i} className="cctx-sep" />
            ) : (
              <Fragment key={i}>
                <Row
                  it={it}
                  itemRole={role ? 'menuitem' : undefined}
                  onHover={() => {}}
                  foldOpen={it.fold ? !!foldOpen[i] : undefined}
                  onPick={() => {
                    // 折叠头：只展开 / 收起，不执行也不关菜单
                    if (it.fold) { setFoldOpen((s) => ({ ...s, [i]: !s[i] })); return }
                    it.onClick()
                    onClose()
                  }}
                />
                {it.fold && foldOpen[i] && it.fold.map((c, j) =>
                  c.sep ? (
                    <div key={j} className="cctx-sep" />
                  ) : (
                    <Row
                      key={j}
                      it={c}
                      nested
                      itemRole={role ? 'menuitem' : undefined}
                      onHover={() => {}}
                      onPick={() => {
                        c.onClick()
                        onClose()
                      }}
                    />
                  )
                )}
              </Fragment>
            )
          )}
        </div>
      )}
    </>,
    document.body
  )
}
