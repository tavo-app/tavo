// 宿主自己在用户项目里跑 git 时的安全参数，以及「这里上面有没有 .git」的异步判断。
//
// **electron-free、零依赖，node --test 直接裸跑。** 相对 import 一律带 .ts。
//
// 为什么要 GIT_SAFE：仓库自己的 .git/config 可以写 `core.fsmonitor=<命令>`，git 在读索引
// （status / diff / add / commit / fetch …）时会把它当钩子执行。用户只是在画布上打开一个
// 别人给的仓库，Git 面板刷新、终端命令的事后对比就会替他跑一次 git status —— 等于打开文件夹
// 就执行了仓库作者写的任意命令。命令行上的 `-c` 优先级最高，盖得住仓库配置。
//
// 盖不住的（别以为加了它就安全了）：`.gitattributes` + `.git/config` 里的 `filter.<名>.clean`
// 在 git status 遇到「时间戳说不清」的文件时同样会执行；fetch 的 `core.sshCommand` 等也是。
// 这些归以后的「信任这个文件夹」，见 03b「宿主跑 git 一律关 fsmonitor」。
import fs from 'node:fs'
import path from 'node:path'

/** 每个在用户项目里跑 git 的宿主调用点都要展开它：`[...GIT_SAFE, ...args]` */
export const GIT_SAFE: readonly string[] = ['-c', 'core.fsmonitor=false']

export interface GitEntryFs {
  realpath(p: string): Promise<string>
  /** `.git` 在不在（目录或文件都算）；不在返回 false，读不出来就抛 */
  exists(p: string): Promise<boolean>
}

const realFs: GitEntryFs = {
  realpath: (p) => fs.promises.realpath(p),
  async exists(p) {
    try {
      const st = await fs.promises.stat(p)
      return st.isDirectory() || st.isFile()
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR') return false
      throw e // 读不出来（EIO / ELOOP …）：别越过它去认更上层的仓库（比如家目录的 dotfiles 仓库）
    }
  }
}

/** 先 realpath 再逐级往上找 .git（目录或文件都算），全程异步；找不到 / 读不出来 = null。
 *  返回找到的那个 `.git` 的绝对路径（真实路径下的）。任务 10 与 A 期 F5 用。
 *  先 realpath 是因为 git 自己按真实路径往上找：项目根是指向仓库子目录的软链时，按字面往上找会找不到。 */
export async function findGitEntry(cwd: string, d: GitEntryFs = realFs): Promise<string | null> {
  try {
    let dir = await d.realpath(cwd)
    for (;;) {
      const entry = path.join(dir, '.git')
      if (await d.exists(entry)) return entry
      const up = path.dirname(dir)
      if (up === dir) return null
      dir = up
    }
  } catch {
    return null
  }
}
