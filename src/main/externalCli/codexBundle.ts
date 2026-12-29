import path from 'node:path'

/** 钉死的上游版本 ↔ resources/codex/manifest.json 的 version，scripts/check-codex-bundle.mjs 硬比对 */
export const CODEX_PINNED_VERSION = '0.162.1'

/** electron-builder extraResources 的 `to`，即打包后 `<Resources>/codex/`。check-codex-bundle.mjs 断言 package.json 里的 `to` 与它相等 */
export const CODEX_RESOURCE_DIR = 'codex'

/** 放进 PATH（最后）的两个目录：`bin/`（codex 本体与 code-mode-host）、`codex-path/`（官方 npm 包装层原本会前置的 rg） */
export function bundledCodexDirs(resourcesDir: string, platform: NodeJS.Platform = process.platform): string[] {
  const P = platform === 'win32' ? path.win32 : path.posix
  const root = P.join(resourcesDir, CODEX_RESOURCE_DIR)
  return [P.join(root, 'bin'), P.join(root, 'codex-path')]
}

/** 本机平台对应的开发期目录名（resources/codex/<os>-<arch>），与 fetch 脚本、extraResources 的 ${os}-${arch} 同一写法 */
export function devTargetName(platform: NodeJS.Platform = process.platform, arch: string = process.arch): string | null {
  const os = platform === 'darwin' ? 'mac' : platform === 'win32' ? 'win' : null
  return os ? `${os}-${arch}` : null
}

/** 启动时算出要放进 PATH 末尾的目录。打包版：<Resources>/codex/；开发版：<repo>/resources/codex/<os>-<arch>/（`npm run codex:fetch` 之后才有）。
 *  codex 本体不在就返回空——**宁可当没带**，也不往 PATH 里塞一个不存在的目录。`exists` 注入是为了能单测。 */
export function resolveBundledCodexDirs(
  o: { packaged: boolean; resourcesPath: string; appPath: string; platform?: NodeJS.Platform; arch?: string },
  exists: (p: string) => boolean
): string[] {
  const platform = o.platform ?? process.platform
  const P = platform === 'win32' ? path.win32 : path.posix
  const dirs = (() => {
    if (o.packaged) return bundledCodexDirs(o.resourcesPath, platform)
    const target = devTargetName(platform, o.arch)
    if (!target) return []
    const root = P.join(o.appPath, 'resources', CODEX_RESOURCE_DIR, target)
    return [P.join(root, 'bin'), P.join(root, 'codex-path')]
  })()
  if (!dirs.length) return []
  return exists(P.join(dirs[0], platform === 'win32' ? 'codex.exe' : 'codex')) ? dirs : []
}
