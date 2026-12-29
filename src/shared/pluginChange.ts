// 插件变更事件的形状（P2，spec 7.8）。主进程广播（main/plugins/pluginChangeHub.ts）与 preload 的 plugins.onChanged 共用，
// 放 shared 是因为 preload / 渲染层不能 import main。id 一律是完整插件 id（如 `eas:video-studio`）。
export type PluginChangeKind = 'enabled' | 'disabled' | 'installed' | 'uninstalled' | 'updated'
export interface PluginChange { id: string; kind: PluginChangeKind }
