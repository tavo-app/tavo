// 页签 / 窄轨的「活动小圆点」（P2 Task 12，spec 7.6：插件正被调用时）：「正被调用」在 AgentChatView 里算（runningPluginIds，Task 11），
// 而 PluginDockHost 包在它外面拿不到 view——AgentChatView 经这个 context 把那份集合报上去。
// 默认值是空操作：不挂 provider（没有停靠容器的地方）时上报无影响。value 必须是稳定对象（PluginDockHost 用 useMemo 包），否则每次都会重渲染整个对话。
// setStates（P2c-2 任务 9）同理：「这家 agent 接不接得了插件」要看当下选中的是谁，外壳也不知道；报的是 pluginStatesForCli 的结果——
// 内置三家恒是那份空的（坏插件按清单判，和以前一样），新 agent 是逐个「接不了」，⋯ 菜单据此和徽标条说同一句话；
// 停靠面板的标题条与「开始」「发给 AI」也按它判（PluginPanel 的 dock.blocked），setAgentName 给那句话点名用。
import { createContext } from 'react'
import type { ChatPluginState } from '../../../../shared/chatPlugin'

export const DockActivityContext = createContext<{ setRunning(ids: ReadonlySet<string>): void; setStates(states: readonly ChatPluginState[]): void; setAgentName(name: string): void }>({ setRunning() {}, setStates() {}, setAgentName() {} })
