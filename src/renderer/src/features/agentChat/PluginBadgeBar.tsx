import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { ChatPluginState, ChatPluginStatus } from '../../../../shared/chatPlugin'
import type { PluginInfo } from '../../../../shared/types'
import type { T } from '../../../../shared/i18n/index.ts'
import { brandVars } from '../../../../shared/cardBrand'
import type { DockState } from '../../layout'
import { useT, useLang } from '../../i18n.ts'
import { useStore } from '../../store'
import { CanvasContextMenu, type CanvasMenuItem } from '../../ui/CanvasContextMenu'
import { CloseIcon } from '../../ui/Icons'
import { autoDismisses, NOTICE_AUTO_MS } from './noticeDismiss.ts'
import { barBadges, pluginBadges, type PluginBadge } from './pluginBadges'
import { brandLogoSvgFor, PluginLogo } from '../canvas/pluginLogos'
import './pluginBadgeBar.css'

const NONE: ReadonlySet<string> = new Set()
const STATUS_KEY = {
  missing: 'chat.plug.status.missing',
  disabled: 'chat.plug.status.disabled',
  conflict: 'chat.plug.status.conflict',
  invalid: 'chat.plug.status.invalid',
  unsupported: 'chat.plug.status.unsupported',
  role: 'chat.plug.status.role'
} as const satisfies Record<Exclude<ChatPluginStatus, 'selected'>, string>
/** 菜单与 ⋯ 按钮之间留的缝（px） */
const MENU_GAP = 4

/** 最近一次拉到的插件清单（模块级）：切视图 / 节点重挂时先用它，不用等 IPC——
 *  否则每次挂载都有一瞬间清单为空，所有徽标会按「已卸载」标红再变回来。第一次挂载、还没拉到时整条不画（不闪红） */
let lastInfos: readonly PluginInfo[] | null = null

export function PluginBadgeBar({ ids, statuses, agentName = '', dock, running, movedOnCanvas = NONE, onOpen, onClose, onRemove, onMove, onDockBack }: {
  /** 这条对话接着的插件（pane.pluginIds，接入顺序） */
  ids: readonly string[]
  /** 会话报的整份状态（view.plugins；空态是空数组），两处都先过 pluginStatesForCli——新 agent 的插件逐个是 unsupported */
  statuses: readonly ChatPluginState[]
  /** 当下这家 agent 的显示名：只有 unsupported 那句悬停说明要点名 */
  agentName?: string
  dock: DockState | undefined
  /** 正被调用的插件（runningPluginIds，同一内容同一个 Set 引用） */
  running: ReadonlySet<string>
  /** 画布上确实存在、属于这条对话的移出节点（pluginPanelEntry.useMovedOnCanvas；不传 = 一个都没有） */
  movedOnCanvas?: ReadonlySet<string>
  onOpen(id: string): void
  onClose(id: string): void
  /** 菜单「从对话移除」：name 是徽标上显示的名字（确认框与结果提示要用），二次确认由调用方经 confirmRemovePlugin 做 */
  onRemove(id: string, name: string): void
  /** 不传就不出「移到画布」「收回到侧面板」两项（P2 Task 13 起对话态 / 空态都接上了） */
  onMove?(id: string): void
  onDockBack?(id: string): void
}): JSX.Element | null {
  const tr = useT()
  // 徽标名是主进程按界面语言给的 displayName；切语言时主进程不发 plugins:changed，所以语言也进依赖、切了就重拉
  const lang = useLang()
  const key = ids.join('\u0000')
  const [infos, setInfos] = useState<readonly PluginInfo[] | null>(lastInfos)
  useEffect(() => {
    if (!ids.length) return
    let live = true
    // 停用 / 卸载 / 更新时主进程推 plugins:changed（Task 7），重拉一次：坏插件立即标红、装回来立即恢复
    const load = (): void => { void window.api.plugins.list().then((l) => { lastInfos = l; if (live) setInfos(l) }).catch(() => {}) }
    load()
    const off = window.api.plugins.onChanged(load)
    return () => { live = false; off() }
    // 依赖用稳定键：pane 上的数组内容不变时引用也不变，但别依赖这一点
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, lang])
  const badges = useMemo(() => (infos ? barBadges(pluginBadges(ids, infos, statuses, dock, running, movedOnCanvas)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, infos, statuses, dock, running, movedOnCanvas])
  /** 开着菜单的那枚徽标（记 id 不记对象：菜单开着时状态可能变，条目按当下的徽标算；徽标没了菜单就不画） */
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; up: boolean } | null>(null)
  if (!ids.length || !infos) return null
  // 一枚都不剩（全在侧面板页签里）：返回 null，承托那边据此不画插件段；两段都空时整条承托不画
  if (!badges.length) return null
  const light = document.documentElement.dataset.theme === 'light'
  const brandStyle = (hex: string | undefined): CSSProperties | undefined => {
    const v = brandVars(hex, light)
    return v ? ({ '--b-rgb': v.rgb } as CSSProperties) : undefined
  }
  const tipOf = (b: PluginBadge): string =>
    [b.name, b.status !== 'selected' ? tr(STATUS_KEY[b.status], { agent: agentName }) : b.panel === 'none' ? tr('chat.plug.toolsOnly') : ''].filter(Boolean).join(' · ')
  const itemsOf = (b: PluginBadge): CanvasMenuItem[] => pluginMenuItems(b, tr, { onOpen, onClose, onRemove, onMove, onDockBack })
  const menuBadge = menu ? badges.find((b) => b.id === menu.id) : undefined
  return (
    <>
      {badges.map((b) => {
        const tip = tipOf(b)
        return (
          <span key={b.id} className="plug-badge" data-plug={b.id} data-tone={b.tone} data-panel={b.panel}
            data-faded={b.faded ? '1' : '0'} data-broken={b.status !== 'selected' ? '1' : '0'} data-unsupported={b.status === 'unsupported' ? '' : undefined} style={brandStyle(b.brandColor)}>
            {/* 点主体 = 菜单里的「打开面板」：两处同一个判据（actions），坏插件与只接工具的没有这一项、点了没动作 */}
            <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost plug-badge-main" data-tip={tip} aria-label={tip}
              onClick={() => { if (b.actions.includes('open')) onOpen(b.id) }}>
              {/* 有自己的 logo 就画 logo（自家彩色底板 / 第三方官方标，内置的可信 SVG 串），没有才是品牌色块（2026-11-19） */}
              {(() => {
                const logo = (b.pluginName ? brandLogoSvgFor(b.pluginName) : null) ?? brandLogoSvgFor(b.name)
                // Eas-Term 体系、没指定 logo：同一风格的彩色底板（PluginLogo 自己判断用线条图标还是几何图形）
                if (!logo && b.eas && b.pluginName) return <i className="plug-badge-brand" data-logo="" aria-hidden="true"><PluginLogo name={b.pluginName} iconDataUrl={b.iconDataUrl} brandColor={b.brandColor} eas size={14} radius={4} /></i>
                return logo
                  ? <i className="plug-badge-brand" data-logo="" aria-hidden="true" dangerouslySetInnerHTML={{ __html: logo }} />
                  : <i className="plug-badge-brand" aria-hidden="true" />
              })()}
              <span className="plug-badge-name">{b.name}</span>
              <i className="plug-badge-dot" aria-hidden="true" />
              {b.panel === 'moved' && <span className="plug-badge-moved" aria-hidden="true">↗</span>}
            </button>
            <button type="button" className="ui-btn ui-btn--sm ui-btn--icon ui-btn--ghost plug-badge-more"
              aria-label={tr('chat.plug.more', { name: b.name })} data-tip={tr('chat.plug.more', { name: b.name })}
              aria-haspopup="menu" aria-expanded={menu?.id === b.id}
              onClick={(e) => {
                // 输入框多半在窗口下半部：锚点在下半部就往上弹（菜单底边贴 ⋯ 的顶边），否则往下
                const r = e.currentTarget.getBoundingClientRect()
                const up = r.top > window.innerHeight / 2
                setMenu({ id: b.id, x: r.left, y: up ? r.top - MENU_GAP : r.bottom + MENU_GAP, up })
              }}>⋯</button>
          </span>
        )
      })}
      {menu && menuBadge && <CanvasContextMenu x={menu.x} y={menu.y} upward={menu.up} items={itemsOf(menuBadge)} onClose={() => setMenu(null)} />}
    </>
  )
}

/** 一枚徽标的 ⋯ 菜单条目（徽标条与页签栏最右的 ⋯ 共用一份，spec 7.6）：按 badge.actions 的顺序，「从对话移除」前加分隔线、标危险。
 *  不给的回调对应的条目不出（页签栏的 ⋯ 不给 onOpen——它就是当前页签，「打开面板」没意义） */
export function pluginMenuItems(b: PluginBadge, tr: T, h: {
  onOpen?(id: string): void
  onClose(id: string): void
  onRemove(id: string, name: string): void
  onMove?(id: string): void
  onDockBack?(id: string): void
}): CanvasMenuItem[] {
  const out: CanvasMenuItem[] = []
  const add = (label: string, desc: string, run: () => void, danger = false): void => { out.push({ label, desc, ...(danger ? { danger: true } : {}), onClick: run }) }
  for (const a of b.actions) {
    if (a === 'open' && h.onOpen) { const f = h.onOpen; add(tr('chat.plug.open'), tr('chat.plug.openDesc'), () => f(b.id)) }
    if (a === 'close') add(tr('chat.plug.close'), tr('chat.plug.closeDesc'), () => h.onClose(b.id))
    if (a === 'move' && h.onMove) { const f = h.onMove; add(tr('chat.plug.move'), tr('chat.plug.moveDesc'), () => f(b.id)) }
    if (a === 'dockBack' && h.onDockBack) { const f = h.onDockBack; add(tr('chat.plug.dockBack'), tr('chat.plug.dockBackDesc'), () => f(b.id)) }
    if (a === 'remove') {
      if (out.length) out.push({ sep: true, label: '', onClick: () => {} })
      add(tr('chat.plug.remove'), tr('chat.plug.removeDesc'), () => h.onRemove(b.id, b.name), true)
    }
  }
  return out
}

/** 「从对话移除」的二次确认（工具栏与空态共用）：危险操作，回车不直接确认。确认后调 detach，成功 / 失败都回一句人话（fail 决定收不收，见 PluginNoteLine）。
 *  starting：空态调用方传「这条对话正在启动」（终审 I1）——启动中的空态直写会被第一份状态事件撤销，这一次不执行、说 chat.plug.starting；
 *  点之前查一次（不弹注定做不了的确认框），确认时再查一次（确认框开着时可能刚好开始启动）。
 *  busyLine：面板说自己还在忙时多加的一句（panelBusyConfirm.busyRemoveLine，2026-10-19）——移除会关掉面板、打断它；不叠第二个确认框 */
export function confirmRemovePlugin(name: string, tr: T, detach: () => Promise<boolean>, note: (text: string, fail: boolean) => void, starting?: () => boolean, busyLine?: string): void {
  if (starting?.()) { note(tr('chat.plug.starting'), true); return }
  useStore.getState().requestConfirm({
    message: tr('chat.plug.removeTitle', { name }) + '\n' + tr('chat.plug.removeBody') + (busyLine ? '\n' + busyLine : ''),
    confirmLabel: tr('chat.plug.removeOk'),
    danger: true,
    onConfirm: () => {
      if (starting?.()) { note(tr('chat.plug.starting'), true); return }
      void detach().then((ok) => note(tr(ok ? 'chat.plug.removed' : 'chat.plug.removeFail', { name }), !ok), () => note(tr('chat.plug.removeFail', { name }), true))
    }
  })
}

/** 徽标相关的一行人话。fail：没接上 / 没移除 / 这一轮还没结束这类失败；seq：每次设置都递增——同一句连续出现也会重新显示、重新计时 */
export interface PluginNote { text: string; fail: boolean; seq: number }
/** 状态 + show(text, fail?) + clear。显示与「收不收」交给 PluginNoteLine。 */
export function usePluginNote(): [PluginNote | null, (text: string, fail?: boolean) => void, () => void] {
  const [note, setNote] = useState<PluginNote | null>(null)
  const seq = useRef(0)
  const show = useCallback((text: string, fail = false) => setNote({ text, fail, seq: ++seq.current }), [])
  const clear = useCallback(() => setNote(null), [])
  return [note, show, clear]
}

/** 那一行人话的样子与去留，照 noticeDismiss.ts 的用户规矩（与 ChatToolbar 的 Notice 同一套）：
 *  成功类 5 秒后自己收、悬停时暂停（移开重新计时）；失败类不自动收，给 × 关闭，或被下一句覆盖。
 *  它不挂在任何插件徽标里——移除最后一个插件时徽标条整条消失，这行还得看得见。 */
export function PluginNoteLine({ note, onDismiss }: { note: PluginNote | null; onDismiss: () => void }): JSX.Element | null {
  const tr = useT()
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clearTimer = (): void => { if (timer.current) { clearTimeout(timer.current); timer.current = null } }
  const arm = (): void => {
    clearTimer()
    if (note && autoDismisses(note.fail)) timer.current = setTimeout(onDismiss, NOTICE_AUTO_MS)
  }
  // 每来一句（seq 变）重新起计时；onDismiss 是 usePluginNote 的稳定 clear，不入依赖
  useEffect(() => {
    arm()
    return clearTimer
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note?.seq])
  if (!note) return null
  return (
    <span className="plug-note" role={note.fail ? 'alert' : 'status'} data-plug-note="1" data-fail={note.fail ? '1' : '0'} onMouseEnter={clearTimer} onMouseLeave={arm}>
      <span className="plug-note-text">{note.text}</span>
      {note.fail && <button type="button" className="ui-btn ui-btn--sm ui-btn--icon ui-btn--ghost plug-note-x" aria-label={tr('chat.tb.close')} data-tip={tr('chat.tb.close')} onClick={onDismiss}>
        <CloseIcon size={10} />
      </button>}
    </span>
  )
}
