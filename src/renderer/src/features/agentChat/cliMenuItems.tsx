// agent 下拉的一行怎么画（ACP 通用化 P2c-1 任务 15，修正第 1 轮）：普通对话的 CLI 下拉与个人助理「⋯ › 用哪个 AI」共用，
// 行数据来自 `cliMenuStatus.ts` 的 `cliMenuRows`，点了做什么（onClick / disabled）由 AgentChatView 给。
//
// · 右侧状态：打开期间还会变的行（`menuStatusLive`：装好、能对话——「正在检测」查回来会换成「待登录」或什么都不写，新 agent 收到推送也会变）
//   不走纯文字 `hint`，改走现成的 `icon` 位画 `<span class="cctx-hint"><SmoothWidth><SwapText/></SmoothWidth></span>`：
//   换字是淡化替换、宽度滑过去，菜单宽度（往左翻开的助理子菜单连左沿）不再一帧跳。这几行**一直挂着**，就绪时传空串——
//   「正在检测 → 什么都不写」也是滑过去的。用户长期规矩「宽高变化要过渡」。`.cctx-hint` 类名照旧（字号 / 透明度 / 靠右都是它管，验收脚本也认它）。
//   其余行（没装 / 运行文件缺失 / 仅终端可用）打开期间不变，照旧纯文字 `hint`。不改 `CanvasContextMenu` 的接口。
// · agent 多于 5 家时，没装的新 agent 收进末尾一项「更多 agent（n）」的子菜单（`foldMoreAgents`，P2c-2 任务 4；收谁由 `foldedAgents` 定）。
// · 当前那家：`checked: true`（菜单给了 role，落成 menuitemcheckbox + aria-checked）+ meta 位一个 aria-hidden 的对勾；「当前」两个字不写。
//   其余行 `checked: false`（2026-12-09，P2c-1 终审 A-M8：原来不给，读屏听到「一个复选项，其余是普通项」，听不出是单选；现在各家同一语义）。
import type { CliInfo } from '../../../../shared/agentChat.ts'
import type { T } from '../../../../shared/i18n/index.ts'
import type { CanvasMenuItem } from '../../ui/CanvasContextMenu'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import { CheckIcon, MoreIcon } from '../../ui/Icons'
import { SmoothWidth } from '../../ui/motion/SmoothWidth.tsx'
import { SwapText } from '../../ui/motion/SwapText.tsx'
import { foldedAgents, menuStatusLive, type CliMenuRow } from './cliMenuStatus.ts'

/** 一行除 onClick / disabled 以外的部分：品牌图标、名字、右侧状态、当前那家打勾 */
export function cliMenuItemBase({ cli, hint, current }: CliMenuRow): Omit<CanvasMenuItem, 'onClick'> {
  return {
    label: cli.displayName,
    leadingIcon: <CliBrandIcon cliId={cli.id} bundled={cli.bundled} />,
    ...(menuStatusLive(cli)
      ? { icon: <span className="cctx-hint"><SmoothWidth><SwapText text={hint ?? ''} /></SmoothWidth></span> }
      : { hint }),
    // 每家都给 checked（终审 A-M8）：全部落成 menuitemcheckbox + aria-checked，没选中的念「未选中」，读屏听得出是一组里选一个；对勾只画当前那家
    checked: current,
    ...(current ? { meta: <CheckIcon size={12} aria-hidden /> } : {})
  }
}

/** 整张菜单：要收的几行挪进末尾「更多 agent（n）」的子菜单，其余先后不变。items 的**最后** clis.length 行与 clis 一一对应（都由 `cliMenuRows` 出来），
 *  前面多出来的（个人助理聊着时那行说明）不是 agent、原样留着。没有要收的就原样还回同一个数组——没有新 agent 时菜单和今天一样。
 *  点子菜单里的行照旧是那一行自己的 onClick */
export function foldMoreAgents(items: CanvasMenuItem[], clis: readonly CliInfo[], selectedId: string | undefined, t: T): CanvasMenuItem[] {
  const folded = foldedAgents(clis, selectedId)
  if (!folded.size) return items
  const lead = items.length - clis.length
  const inside = (_: CanvasMenuItem, i: number): boolean => i >= lead && folded.has(clis[i - lead].id)
  return [
    ...items.filter((it, i) => !inside(it, i)),
    { label: t('chat.cliMenu.more', { n: folded.size }), leadingIcon: <MoreIcon size={14} />, testId: 'cli-menu-more', sub: items.filter(inside), onClick: () => {} }
  ]
}
