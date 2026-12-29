// 手机上看这段对话的「插件」和「终端」（2026-12-23）：和电脑右侧那两页同一份数据，只读。零 electron。
// 接了哪些插件、快捷终端是哪个，只有电脑窗口知道（ChatDock，渲染层 features/phone/chatDock.ts 给）；窗口没回应就明说，不拿空的糊弄。
// 终端输出是原样的命令行内容：先整体打码（私钥会跨好几行），再把绝对路径换成相对的。
import type { AssetResult, AssetScope, AssetUsage } from '../../shared/assetTransfer.ts'
import { phoneMobilePanels, type PhoneMobilePanel } from '../../shared/phonePanel.ts'
import { headCut } from '../../shared/textCut.ts'
import { maskSecrets } from '../../shared/turnFailure.ts'
import type { PluginInfo } from '../../shared/types.ts'
import { chatScopeArgs } from './chatAssets.ts'

/** 渲染层回的：这段对话是谁、接了哪些插件、快捷终端怎样（没开过 status = null） */
export interface ChatDock { scope: AssetScope; attached: string[]; term: { ptyId: string | null; status: 'starting' | 'live' | 'exited' | 'failed' | null; running: boolean } }
export interface DockDeps { dock(a: { projectId: string; nodeId?: string; sessionId?: string }): Promise<ChatDock | null> }
type Res = { code: number; body: unknown }

async function dockOf(args: Record<string, unknown>, d: DockDeps): Promise<ChatDock | Res> {
  const a = chatScopeArgs(args)
  if (!a) return { code: 400, body: { error: 'bad-args' } }
  try { return (await d.dock(a)) ?? { code: 404, body: { error: 'not-in-frame' } } } catch { return { code: 503, body: { error: 'window-closed' } } }
}

/** ok = 接着、手机上能打开；desk = 接着、要到电脑上用；detached = 用过、现在没接；disabled / uninstalled = 关掉了 / 卸了 */
export type PhonePluginState = 'ok' | 'desk' | 'detached' | 'disabled' | 'uninstalled'
export interface PhonePluginRow { id: string; name: string; used: boolean; attached: boolean; state: PhonePluginState; panel?: PhoneMobilePanel }
export interface ChatPluginsDeps extends DockDeps {
  usage(s: AssetScope): Promise<AssetResult<AssetUsage>>
  /** 已按界面语言换好名字的插件清单 */
  plugins(): readonly PluginInfo[]
  /** 这台手机能不能开面板（只读档不能） */
  panels: boolean
}
export async function chatPlugins(args: Record<string, unknown>, d: ChatPluginsDeps): Promise<Res> {
  const k = await dockOf(args, d)
  if ('code' in k) return k
  const infos = d.plugins(), u = await d.usage(k.scope)
  // 用过哪些：同电脑（ConversationShelf）——存档里记的 id，加上按 MCP 服务器名认出来的。读不了就只列接着的
  const used = new Set(u.ok ? [...u.value.ids, ...infos.filter((i) => u.value.servers.some((x) => x === i.name || Object.hasOwn(i.mcpServers ?? {}, x))).map((i) => i.id)] : [])
  const panels = d.panels ? phoneMobilePanels(infos) : []
  const row = (id: string): PhonePluginRow => {
    const info = infos.find((i) => i.id === id), attached = k.attached.includes(id), panel = panels.find((p) => p.pluginId === id)
    const state = !attached ? 'detached' : !info ? 'uninstalled' : info.enabled === false ? 'disabled' : panel ? 'ok' : 'desk'
    return { id, name: info?.displayName || id, used: used.has(id), attached, state, ...(panel ? { panel } : {}) }
  }
  const order = [...infos.filter((i) => used.has(i.id)).map((i) => i.id), ...used, ...k.attached]
  return { code: 200, body: { data: { rows: [...new Set(order)].map(row) } } }
}

const LINES = 300, LINE_MAX = 2000
export interface ChatTermDeps extends DockDeps {
  tail(ptyId: string, lines: number): string[]
  /** 项目目录、家目录：前一个去掉，后一个写成 ~ */
  roots: readonly [project: string, home: string]
}
export async function chatTerm(args: Record<string, unknown>, d: ChatTermDeps): Promise<Res> {
  const k = await dockOf(args, d)
  if ('code' in k) return k
  const { ptyId, status, running } = k.term
  const state = status === null ? 'none' : status === 'live' && running ? 'running' : status
  return { code: 200, body: { data: { lines: ptyId ? clean(d.tail(ptyId, LINES), d.roots) : [], state } } }
}
function clean(lines: readonly string[], [project, home]: readonly [string, string]): string[] {
  if (!lines.length) return []
  // eslint-disable-next-line no-control-regex
  let t = lines.join('\n').replace(/\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
  t = maskSecrets(t)
  if (project) t = t.replaceAll(project + '/', '').replaceAll(project, '.')
  if (home) t = t.replaceAll(home, '~')
  return t.split('\n').map((l) => (l.length > LINE_MAX ? headCut(l, LINE_MAX) + '…' : l))
}
