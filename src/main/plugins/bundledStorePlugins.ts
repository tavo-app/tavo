// 源码住在 plugins-store/、同时随包内置的插件（2026-10-16 起：视频导演台）。
// 打包时由 package.json extraResources 拷进 Resources/plugins/<name>，与 resources/plugins 下的同级；
// 开发态没有这一步，所以由 devBundledStoreDirs 补上同一批目录，让开发和正式包看到的内置插件一致。
// 加一个就同时改 package.json；bundledStorePlugins.test.ts 会核对两边。
import path from 'node:path'

export const BUNDLED_STORE_PLUGINS: readonly string[] = ['video-studio']

export function devBundledStoreDirs(appPath: string): string[] {
  return BUNDLED_STORE_PLUGINS.map((n) => path.join(appPath, 'plugins-store', n))
}
