// 执行清单 ↔ 页签侧面板（P2 Task 14，spec 7.9）：PluginDockHost 包在对话外面、拿不到清单状态；PlanCard 在对话里、是清单状态的唯一持有者。
// PlanCard 经这个 context 知道「侧面板出现了」（就不出浮卡 / 芯片）、把页签头（终止 / 未保存 / 错误条）portal 进 headerSlot，并把摘要 publish 给宿主
// （页签标签 n/N、转圈、窄轨进度环、「新清单闪一下」）；面板里撤回完成 / 归档后宿主递增 refreshTick 让 PlanCard 重读。
// value 必须是稳定对象（PluginDockHost 用 useMemo / useCallback 包），否则每次都会让 PlanCard 重新发布。
// 个人项目画布的对话工作栏（2026-11-30 Task 8，用户 Q6「我需要以前的那个列表 紧凑一些」）：清单页就是旧浮卡那张紧凑列表——
// 工作栏给的是 listSlot，PlanCard 把 PlanCardContent（连同未保存 / 错误两行）portal 进去，不再有页签头 + 插件 iframe。
// 两个槽不会同时有：有工作栏时没有单页标签（PluginDockHost 的 present = !shelf && …）。
import { createContext } from 'react'
import type { PlanSummary } from './planSide'

export interface PlanSideCtx { sidePanel: boolean; headerSlot: HTMLElement | null; listSlot: HTMLElement | null; publish(s: PlanSummary | null): void; refreshTick: number }

/** 默认关：不挂 provider 的地方（分屏无插件、测试）PlanCard 一字不变。
 *  sidePanel = 侧面板出现，**或**插件清单首次还没到、侧面板可能会出现（最多 PluginDockHost 的 PLAN_HOLD_MS）——这段时间也压住浮卡，免得重启时先闪一下浮卡再收进页签 */
export const PlanSideContext = createContext<PlanSideCtx>({ sidePanel: false, headerSlot: null, listSlot: null, publish() {}, refreshTick: 0 })

/** 只有「单页标签出现了没有」一个布尔（= PluginDockHost 的 present，严格按范围裁决 7，不含上面的等待期）：给 AgentChatView
 *  关旧详情弹窗用——那里的清单页签就是清单插件面板，详情弹窗多余。工作栏不算（它的「查看详情」就是开这个弹窗，Task 8）。
 *  拆出来是因为 AgentChatView 订阅整个 PlanSideContext 的话，headerSlot / refreshTick 一变整条对话就重渲染（这条对话出过 Markdown 重渲染的性能事故） */
export const PlanSidePanelContext = createContext(false)
