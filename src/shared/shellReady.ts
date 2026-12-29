// 新开的终端什么时候能往里写命令。preload 用（pty.whenReady），放 shared 是因为 preload 引的值模块两个工程都要看得见。
//
// 不能按固定时间猜：启动脚本里停下来提问（「要更新吗 [y/N]」）时，写进去的字会被那个提问吃掉第一个，
// `claude auth login` 变成 `laude auth login`（2026-12-22 用真 zsh 量过；单纯启动慢倒不丢字，只是多回显一遍）。

/** 「可以粘贴了」的开关。zsh 每次画好提示符都会打开它，画提示符之前不会有 */
const PROMPT_MARK = '\x1b[?2004h'

/** 这个 shell 保证会发上面那个标记：就只认标记，安静不算数。别的 shell 不保证（macOS 自带的 bash 3.2、PowerShell） */
export const marksPrompt = (shell: string): boolean => /(^|\/)zsh$/.test(shell)

const LIMITS = {
  /** 不发标记的 shell：吐完启动输出后安静这么久，当它就绪 */
  quietMs: 800,
  /** 不发标记的 shell：总共最多等这么久（一直不出声，或一直在输出） */
  silentMs: 8000,
  /** 说好会发标记却一直没发（用户关掉了这个功能，或停在提问上没人理）：最多等这么久，不让命令无声消失 */
  markMs: 30_000
}

/** @param listen 挂上输出与退出两个监听，返回退订。只看不取：不许走会取走开头缓冲的那条订阅
 *  @returns ready：true = 可以写了；false = 终端已经没了，不用写。stop：终端被关掉时调 */
export function watchShellReady(
  marks: boolean,
  listen: (onData: (data: string) => void, onExit: () => void) => () => void,
  limits = LIMITS
): { ready: Promise<boolean>; stop: () => void } {
  let settle!: (ok: boolean) => void
  const ready = new Promise<boolean>((resolve) => { settle = resolve })
  let quiet: ReturnType<typeof setTimeout> | undefined
  let done = false
  let tail = ''
  const finish = (ok: boolean): void => {
    if (done) return
    done = true
    clearTimeout(quiet)
    clearTimeout(cap)
    off()
    settle(ok)
  }
  const cap = setTimeout(() => finish(true), marks ? limits.markMs : limits.silentMs)
  const off = listen((data) => {
    const seen = tail + data
    if (seen.includes(PROMPT_MARK)) return finish(true)
    tail = seen.slice(1 - PROMPT_MARK.length) // 标记可能被切成两段送到
    if (marks) return
    clearTimeout(quiet)
    quiet = setTimeout(() => finish(true), limits.quietMs)
  }, () => finish(false))
  return { ready, stop: () => finish(false) }
}
