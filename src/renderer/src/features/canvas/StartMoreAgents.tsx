// 起始页（空 Frame 与分屏空态）那三颗下面的「更多 AI」：新 agent（通用 ACP）从这里开（ACP 通用化 P2c-2 任务 8，用户定 U2）。
// 一家新 agent 都没有时 FrameStart 根本不挂它。样子和「先开个终端」同一档；不带 `.cframe-start-btn`（那三颗的类名，验收脚本按它数三颗）。
//
// 菜单的每一行、状态词、「更多 agent（n）」收谁都走对话里 agent 下拉那一套（cliMenuStatus.ts / cliMenuItems.tsx），别在这里另写一份；
// 只有「几家才收」的算法不同：这里只数新 agent（见 startMoreItems）。
// 状态只在菜单开着时读：打开各读一次、收到推送只重读那一家，**绝不起它的程序**（watchMenuAcp 用的是 'peek'）；关了就不再读。
// 选中：先记「亲手选过它」（chosenAcp.ts），再由 FrameStart 以 handPicked 建面板——要不要弹登录由对话视图判。
import { useLayoutEffect, useState } from 'react'
import type { CliInfo } from '../../../../shared/agentChat'
import type { T } from '../../../../shared/i18n/index.ts'
import { useT } from '../../i18n.ts'
import type { CanvasMenuItem, MenuPoint } from '../../ui/CanvasContextMenu'
import { MoreIcon } from '../../ui/Icons'
import { Menu, useMenuTrigger } from '../../ui/Menu'
import type { AuthProbe } from '../agentChat/ompAuthProbe.ts'
import { markAcpChosen } from '../agentChat/chosenAcp.ts'
import { cliMenuRows, peekMenuProbes, watchMenuAcp } from '../agentChat/cliMenuStatus.ts'
import { cliMenuItemBase, foldMoreAgents } from '../agentChat/cliMenuItems'
import { moreAgents } from './startChoices.ts'

type Probes = Record<string, AuthProbe | null>

/** 菜单里的行：清单里的新 agent。没有「当前那家」——点一行是用它开一个新对话，所以不给 `checked`（普通条目，读屏不念「未选中」）。
 *  收不收「更多 agent」**只数新 agent**（对话下拉连内置三家一起数）：外面已经是「更多 AI」，只有两三家还再套一层没意义。
 *  一家都没装、又到了要收的家数时，收完只剩「更多 agent」一行：直接把里面的列出来 */
export function startMoreItems(clis: readonly CliInfo[], probes: Probes, pick: (cli: CliInfo) => void, t: T): CanvasMenuItem[] {
  const agents = moreAgents(clis)
  const all = cliMenuRows(agents, probes, undefined, t).map((row): CanvasMenuItem => ({ ...cliMenuItemBase(row), checked: undefined, onClick: () => pick(row.cli) }))
  const items = foldMoreAgents(all, agents, undefined, t)
  return items.length === 1 && items[0].sub ? items[0].sub : items
}

/** 等第二下最多等多久：系统的双击间隔一般是半秒，留够余量 */
const SECOND_CLICK_MS = 2000
/** 选中一行菜单就关了：双击的话第二下按在下面的画布上，画布的双击会打开文件选择器。选中时调一次，吃掉**紧跟着**的那一次 dblclick。
 *  又从头点起（按下时 detail 不到 2）或一直没有第二下就撤掉，不耽误之后在画布上双击。面板建好后入口自己就卸掉了，所以挂在 window 上、不跟组件走 */
function swallowSecondClick(): void {
  const done = new AbortController()
  const opts = { capture: true, signal: done.signal }
  window.addEventListener('dblclick', (e) => { e.stopPropagation(); done.abort() }, opts)
  window.addEventListener('mousedown', (e) => { if (e.detail < 2) done.abort() }, opts)
  setTimeout(() => done.abort(), SECOND_CLICK_MS)
}

export function StartMoreAgents({ clis, disabled, onPick }: { clis: readonly CliInfo[]; disabled: boolean; onPick: (cliId: string) => void }): JSX.Element {
  const tr = useT()
  const [at, setAt] = useState<MenuPoint | null>(null)
  const [probes, setProbes] = useState<Probes>({})
  const open = at !== null
  const trigger = useMenuTrigger(open)
  const agents = moreAgents(clis)
  // 开着期间清单会因为推送重取（登录态也在里面）：只有「有哪几家、装没装」变了才重新各读一次，登录态那部分推送自己会重读
  const listed = JSON.stringify(agents.map((c) => [c.id, c.available]))
  useLayoutEffect(() => {
    if (open) return watchMenuAcp(agents, window.api, (p) => setProbes((cur) => ({ ...cur, ...p })))
  }, [open, listed]) // eslint-disable-line react-hooks/exhaustive-deps -- agents 每次渲染都是新的，它变没变看 listed
  const label = tr('canvas.start.moreAi')
  return (
    // 菜单虽然画在 body 上，React 的事件仍往这里冒：双击入口、双击菜单里点了不关的那行，都不许落到画布（画布的双击 = 打开文件选择器）；
    // 双击某一家不归这里管——第一下菜单就关了，见 swallowSecondClick
    <span onDoubleClick={(e) => e.stopPropagation()}>
      <button
        ref={trigger.ref}
        {...trigger.props}
        type="button"
        className="cframe-start-term"
        data-testid="start-more-ai"
        disabled={disabled}
        onClick={(e) => {
          if (trigger.intent(e) === 'close') { setAt(null); return }
          // 上次读到的当第一帧（同对话里的下拉）：不空一下再冒出状态来
          setProbes(peekMenuProbes(agents, undefined))
          setAt(trigger.pointOf(e.currentTarget))
        }}
      >
        <MoreIcon size={12} />
        {label}
      </button>
      {at && (
        <Menu {...at} ariaLabel={label} returnFocusTo={trigger.ref} onClose={() => setAt(null)}
          items={startMoreItems(clis, probes, (cli) => { swallowSecondClick(); markAcpChosen(cli.id); onPick(cli.id) }, tr)} />
      )}
    </span>
  )
}
