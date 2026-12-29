import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { useStore } from '../../store'
import { resolveTheme, xtermTheme } from '../../themes'
import { useT } from '../../i18n.ts'

export type LoginTerminalProps =
  | { command: string; open?: undefined; onExit?: undefined }
  | { command?: undefined; open: () => Promise<{ ok: true; ptyId: string } | { ok: false; error: string }>; onExit: (code: number | null) => void }

export function LoginTerminal({ command, open, onExit }: LoginTerminalProps): JSX.Element {
  const tr = useT()
  const hostRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')
  /** 盖着「正在打开」的那层：只有 open 那一路有 */
  const [opening, setOpening] = useState(command === undefined)
  const openRef = useRef(open)
  openRef.current = open
  const exitRef = useRef(onExit)
  exitRef.current = onExit

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let ptyId = ''
    let off: (() => void) | undefined
    let offExit: (() => void) | undefined
    let disposed = false
    const colors = xtermTheme(resolveTheme(useStore.getState().theme))
    const term = new Terminal({
      // 底透明：底色归外框（agentChat.css 的 .ac-login-term-host）。画布终端那份底是给大面积阅读区配的，亮色下近乎纯白，放进白弹窗里看不出边界。
      // **只把透明度归零，RGB 留主题自己的**：xterm 拿它算选中底色与反色字色、不看透明度，写成透明的黑，亮色下选中的网址就是黑底黑字
      theme: { ...colors, background: colors.background?.replace(/[\d.]+\)$/, '0)') },
      fontSize: 12, /* ac-fs-allow: 终端是等宽输出区，跟对话正文字号缩放会破坏列宽 */
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      cursorBlink: true,
      // 它自己的全屏界面要原样：同画布终端，不改换行
      ...(command === undefined ? {} : { convertEol: true })
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(host)
    try { fit.fit() } catch { /* 首帧尺寸还没定，ResizeObserver 会补 */ }
    const ro = new ResizeObserver(() => { try { fit.fit() } catch { /* 同上 */ } })
    ro.observe(host)
    const input = term.onData((d) => { if (ptyId) window.api.pty.write(ptyId, d) })
    const resize = term.onResize(({ cols, rows }) => { if (ptyId) window.api.pty.resize(ptyId, cols, rows) })
    /** 拿到终端：先接输出，再做别的 */
    const attach = (id: string): void => {
      off = window.api.pty.onData(id, (d) => term.write(d))
      ptyId = id
      window.api.pty.resize(id, term.cols, term.rows)
    }
    void (async () => {
      try {
        if (command === undefined) {
          const r = await openRef.current?.()
          if (!r?.ok) return
          if (disposed) { window.api.pty.kill(r.ptyId); return }
          attach(r.ptyId)
          offExit = window.api.pty.onExit(r.ptyId, (code) => exitRef.current?.(code))
          setOpening(false)
          // 用户刚点了「登录」，接着就要在里面按键：焦点给终端。他已经跑到别处去了（不在这个弹窗里）就不抢
          const at = document.activeElement
          if (!at || at === document.body || host.closest('[role="dialog"]')?.contains(at)) term.focus()
          return
        }
        const r = await window.api.pty.create({})
        if (disposed) { window.api.pty.kill(r.id); return }
        attach(r.id)
        // 等 shell 就绪再打登录命令：它还在问「要更新吗」时打进去，第一个字会被吃掉
        if (await window.api.pty.whenReady(r.id) && !disposed) window.api.pty.write(r.id, `${command}\r`)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
    })()
    return () => {
      disposed = true
      ro.disconnect()
      off?.()
      offExit?.()
      input.dispose()
      resize.dispose()
      if (ptyId) window.api.pty.kill(ptyId)
      term.dispose()
    }
  }, [command])

  return (
    <div className="ac-login-term">
      {error && <p className="ac-login-err" role="alert">{error}</p>}
      <div className="ac-login-term-host" ref={hostRef} data-login-terminal>
        {opening && <span className="ac-login-term-wait">{tr('chat.acp.setup.opening')}</span>}
      </div>
      {command !== undefined && <p className="ac-login-term-note">{tr('chat.cliSetup.termNote')}</p>}
    </div>
  )
}
