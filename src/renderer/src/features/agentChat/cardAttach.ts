// 征询卡「选中即接上插件」的纯函数（2026-10-16；P2 2026-10-18 改成多 id、不再等空闲）：取用户选中的插件 id；
// 卡片不接的先筛掉、其余一次投递给接入入口；把接插件结果写成一行人话，拼在卡片回应前面发给 AI。
import { attachEligibility, type AttachKind, type EligibilitySource } from '../../../../shared/attachEligibility.ts'
// 只要类型：pluginChatCore 反过来 import 本文件的 AttachablePlugin 类型，运行时不能成环
import type { AttachResult } from './pluginChatCore'

// 取选中插件 id、把接入结果写成人话：2026-10-21 挪到 shared/cardHuman.ts（手机回应征询卡时主进程也要用，必须同一份）
export { pickedAttachIds, attachLines } from '../../../../shared/cardHuman.ts'

/** 征询卡能接哪些插件：统一判据（shared/attachEligibility.ts）——有工具的接进对话、只有面板的打开面板；focus 不再是条件（2026-10-17 P1）。
 *  选项里写了别的 id（没装 / 关掉 / 系统插件 / 没工具也没面板）一律不接，回「没接上」那一行。
 *  **卡片 / 兜底入口比 @ 更严，不接系统插件**（`card: true`，终审 Ruling 14）：@ 是用户亲手选的，系统插件（电脑视野等）照旧能用 @ 接；
 *  卡片是 AI 发起的——网页注入等能让 AI 摆出一张「继续 ⇢ 电脑视野」的卡诱用户点中截屏类系统插件。主进程闸门（pluginAttach.ts）也不拦系统插件，所以这道只能挡在这里。 */
export type AttachablePlugin = EligibilitySource & { displayName: string }
const CARD_CTX = { card: true } as const
export function isCardAttachable(p: AttachablePlugin | undefined): boolean { return attachEligibility(p, CARD_CTX).kind !== null }
/** 卡片上 ⇢ 提示用的接入信息：id 解析到可接插件才有（否则 undefined，⇢ 不显示）——真实显示名 + 接入方式
 *  （tools = 接进对话；panel = 只打开面板，悬停提示据此不乱承诺「接进对话」）。 */
export function attachableInfo(list: readonly AttachablePlugin[], id: string): { name: string; kind: AttachKind } | undefined {
  const p = list.find((x) => x.id === id)
  const kind = attachEligibility(p, CARD_CTX).kind
  return p && kind ? { name: p.displayName, kind } : undefined
}
export function attachableName(list: readonly AttachablePlugin[], id: string): string | undefined {
  return attachableInfo(list, id)?.name
}

/** 选中带 attachPluginId 的选项后接插件（P2）：卡片不接的（系统插件 / 没装 / 停用，见 isCardAttachable）回 ineligible，其余**一次投递**给接入入口
 *  （主进程合并成一次重启；只有面板的应用也一起投递，主进程把它记进列表、不停进程）。任何一步之后发现已 dispose（卸载 / 换会话）就回 'disposed'，
 *  调用方据此**什么都不落盘**（重新加载时这张卡被 settleOnLoad 标成已过期、只读，不会显示成假的「已回应」）。主进程忙也收，不再等空闲。
 *  纯编排，依赖都由调用方注入，便于测试。 */
export async function runCardAttach(o: {
  ids: readonly string[]
  list: () => Promise<readonly AttachablePlugin[]>
  isDisposed: () => boolean
  attach: (ids: string[]) => Promise<AttachResult[]>
}): Promise<AttachResult[] | 'disposed'> {
  const list = await o.list().catch(() => [] as AttachablePlugin[])
  if (o.isDisposed()) return 'disposed'
  const nameOf = (id: string): string => list.find((x) => x.id === id)?.displayName ?? id
  const ok = o.ids.filter((id) => isCardAttachable(list.find((x) => x.id === id)))
  const done = ok.length ? await o.attach(ok).catch(() => ok.map((id): AttachResult => ({ id, ok: false, name: nameOf(id) }))) : []
  if (o.isDisposed()) return 'disposed'
  return o.ids.map((id) => done.find((x) => x.id === id) ?? { id, ok: false, reason: 'ineligible', name: nameOf(id) })
}
