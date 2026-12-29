// 画布节点标题栏、分屏头显示什么名字（P2c-1 任务 7，计划 B2）。纯函数，不碰 store / React，node --test 直接跑。
//
// 显示 = 节点上手动起的名（canvas 节点的 n.name）→ 这里算的自动名。PaneLayer 把两样分开传给 PaneView（canvasRect.name / autoName），
// 让「这个名字是不是用户起的」看得出来。改名框的初值是双击那一刻显示的名字（手动名 → 自动名，终端 / 文件节点就是标签标题，和改版前一样）；
// 原样回车不会把对话标题冻成手动名，靠的是 ui/useInlineEdit.ts：提交值（归一化后）等于初值 = 没改，走取消、不调 renameNode
// （行为测试 nodeRename.test.mjs）。改版前也是这条兜底，并不存在「回车把项目名冻成手动名」的旧问题。
//
// 自动名：AI 对话 = 标签自定义名 → 对话标题（chatTitles 注册表）→ 标签标题；别的面板 = 标签标题（与改版前相同）。
// 和侧栏会话行 sessionTitle 同一个先后；区别只在兜底——节点退回标签标题，侧栏退回「新对话」。
// 为什么对话标题要压过标签标题：标签在没改过名时是**项目名**（tabsSlice.openAgentPane 的 `title: project?.name`），
// 同一个项目开五个对话，五个节点头都是同一个名字。
import type { PaneKind } from '../../layout'
import { sessionTitle } from '../agentChat/chatTitle.ts'
import { rowModelText } from '../../../../shared/modelBadge.ts'

export function nodeAutoName(o: { kind: PaneKind; tabTitle: string; customTitle?: boolean; chatTitle?: string }): string {
  if (o.kind !== 'agent' || o.customTitle) return o.tabTitle
  return o.chatTitle || o.tabTitle
}

/** 分屏头（AgentChatView 的 slimBar，demo 第 1 屏主区头「agent 图标 · 对话名 · 模型」）的两段字：
 *  标题 = 侧栏会话行同一个 sessionTitle（标签自定义名 → 对话标题 → 兜底「新对话」）；
 *  模型 = 芯片上那串过一遍 rowModelText（ET-harness 的「服务商/模型」只留模型段，同对话行）；传 '' = 不知道（空态），不显示 */
export function splitHeadText(o: { customTitle?: string; chatTitle?: string | null; fallback: string; model: string }): { title: string; model: string } {
  return {
    title: sessionTitle({ customTitle: o.customTitle, chatTitle: o.chatTitle, fallback: o.fallback }),
    model: o.model ? rowModelText(o.model) : ''
  }
}
