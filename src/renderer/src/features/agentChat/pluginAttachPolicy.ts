// @ 里的插件候选：选中时是「接上它」还是「只能提示」（纯函数，单测直接跑；composerSources.ts 调用）。
// 背景（2026-10-13）：原先 @ 里所有没绑定的插件都是灰的（「在这里引用接不上插件」），因为插件工具只在建对话时接进会话。
// 0.4.132 起主进程有「就地接上」（agentChat:attachPlugin，只对实测过的 CLI 开放，见 shared/chatPlugin.ts ATTACH_VERIFIED_CLIS），
// 所以 @ 选中一个插件 = 接进当前对话 + 打开它的面板；做不到的情况要给出具体原因，不再一律灰着。
// P2（2026-10-18）：一个对话可同时接多个（已经接了别的也能接这一个）；忙也能接——主进程队列本轮结束再停进程，
// 所以不再有「忙」「已绑别的」两种灰态；已接着的插件行是 bound（选中 = 打开 / 切到它的面板）。
// P2c-2 任务 9（2026-12-10）：名单外的 agent（新加的那些）**新对话里也接不了**——它们的会话只装 eas-term 与笔纵，新开一个也一样。
// 原来「新对话任何 CLI 都能接」会让人选上一个永远用不了的插件；提示也不能再用 pluginBindHint（它让人「新开一个接好它的对话」）。
import { ATTACH_VERIFIED_CLIS } from '../../../../shared/chatPlugin.ts'
import { pluginUsableByAgent } from '../../../../shared/acpPlugins.ts'

export interface PluginAttachCtx {
  /** running：已经有会话（工具栏里的输入框）；new：新对话还没开始（空态输入框，插件在建会话时绑定；接不接得上看选中的是哪家 agent） */
  mode: 'running' | 'new'
  cli?: string
  /** 这个对话已接着的插件（P2 起可以多个） */
  boundPluginIds: readonly string[]
}

export type PluginRowState =
  | { kind: 'bound' }
  | { kind: 'attach' }
  /** hintKey 里的 `{agent}` 由画这一行的 SlashPicker 填（它手里有当下那家的显示名） */
  | { kind: 'blocked'; hintKey: 'chat.picker.pluginBindHint' | 'chat.picker.pluginBeforeStart' | 'chat.plug.status.unsupported' }

export function pluginRowState(pluginId: string, ctx: PluginAttachCtx): PluginRowState {
  if (ctx.boundPluginIds.includes(pluginId)) return { kind: 'bound' }
  if (ctx.cli && !pluginUsableByAgent(ctx.cli, pluginId)) return { kind: 'blocked', hintKey: 'chat.plug.status.unsupported' }
  // 名单内的新 agent：新对话里可选（建会话时接好）；进行中的没实测过中途换 MCP，要在开对话前接
  if (ctx.mode === 'running' && ctx.cli && !ATTACH_VERIFIED_CLIS.includes(ctx.cli)) return { kind: 'blocked', hintKey: 'chat.picker.pluginBeforeStart' }
  // 还不知道是哪家：新对话照常能选（选定之后按上一行重算），进行中的对话不冒险
  if (ctx.mode === 'running' && !ctx.cli) return { kind: 'blocked', hintKey: 'chat.picker.pluginBindHint' }
  return { kind: 'attach' }
}
