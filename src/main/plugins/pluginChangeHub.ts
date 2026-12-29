import { invalidateSendGlobals } from '../agentChat/roomSendGlobals.ts'
// 插件变更广播（P2，spec 7.8）：启用 / 停用 / 安装 / 卸载 / 更新时通知所有关心的人——
// pluginHost（停插件进程、面板标 stale）、session（给接着这个插件的对话重发整份状态，徽标立刻标红）、渲染层（plugins:changed，徽标条 / 页签重拉清单）。
// 以前 plugins.ts 只有一个 disabledHook 槽位，只有 pluginHost 订得到，对话侧要等下一条消息才知道。零 electron。
// PluginChange.id 一律是完整插件 id（如 `eas:video-studio`）；session 拿它跟 rec.pluginIds 比。
// 类型定义在 shared/pluginChange.ts（preload 要用，不能 import main），这里再导出，主进程照常从本文件取。
import type { PluginChange } from '../../shared/pluginChange.ts'
export type { PluginChange, PluginChangeKind } from '../../shared/pluginChange.ts'

// 每次订阅包一层对象：同一个函数订两次也是两条订阅，各自退订互不影响
const subs = new Set<{ cb: (c: PluginChange) => void }>()

export function onPluginChanged(cb: (c: PluginChange) => void): () => void {
  const sub = { cb }
  subs.add(sub)
  return () => { subs.delete(sub) }
}

let configurationGeneration = 0
/** Main-only monotonic fact, including disable/re-enable before any observer. */
export function pluginConfigurationGeneration(): number { return configurationGeneration }

export function invalidatePluginConfiguration(): void { configurationGeneration++; invalidateSendGlobals() }

export function emitPluginChanged(c: PluginChange): void {
  invalidatePluginConfiguration()
  for (const sub of [...subs]) {
    try { sub.cb(c) } catch (e) {
      // 一个订阅者出错不连累别的，但要留痕：以前 disabledHook 抛错会让 setEnabled 的 IPC 直接拒绝，现在被吞掉就只剩这一行（Task 7 审查）
      console.error(`[plugin] 插件变更（${c.kind} ${c.id}）的订阅者出错：${e instanceof Error ? e.message : String(e)}`) // i18n-allow: 日志
    }
  }
}
