// 「整片 / 私有」位置的同一份来源：家目录、AI 工具目录、临时目录根。
// 两个消费者——本机网页的宽目录（localPageSession.wideOpts → localPage.isWideDir）与登记项目前拦目录
// （projects.folderGuardCtx → projectFolderGuard.folderVerdict）——都从这里取，别再各写一份名单
// （wideRoots.test.ts 读两边源码钉着；评审 2026-11-27 抓到过两份对不上：一边有 ~/.omp、/var/tmp，一边没有）。
// 零 electron（appHome.ts 只引 os），单测直接 import。
import os from 'node:os'
import path from 'node:path'
import { applicationHome } from '../appHome.ts'

/** 家目录下 AI CLI 的配置 / 凭证目录 */
export const TOOL_DIR_NAMES = ['.claude', '.codex', '.eas', '.omp'] as const

/** 这台机器上要当成「家目录」的位置：os.homedir() 与 Lab 隔离时的 applicationHome()（两边可能不同，都算） */
export function hostHomes(): string[] {
  return [...new Set([os.homedir(), applicationHome()])]
}

/** 每个家目录下的工具目录（原样拼接，不 realpath；需要的调用方自己解析） */
export function toolDirsOf(homes: readonly string[], platform: NodeJS.Platform): string[] {
  const api = platform === 'win32' ? path.win32 : path.posix
  return [...new Set(homes)].flatMap((h) => TOOL_DIR_NAMES.map((d) => api.join(h, d)))
}

/** 临时目录根：os.tmpdir() 加上系统的几处公共临时目录（darwin 另加 /private/var/folders，tmpdir 都在它下面）。win32 只有 tmpdir */
export function tempRootsOf(tmpdir: string, platform: NodeJS.Platform): string[] {
  if (platform === 'win32') return [tmpdir]
  const roots = [tmpdir, '/tmp', '/private/tmp', '/var/tmp', '/private/var/tmp']
  if (platform === 'darwin') roots.push('/private/var/folders')
  return [...new Set(roots)]
}
