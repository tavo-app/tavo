// 跑一条「确定性检查」命令，把真实结果带回来。
//
// 这个文件是整个插件 0.2.0 改方向的支点：登记一条规则时，proof 不再是 AI 写的一段话，
// 而是插件**亲自跑一遍**拿到的退出码与输出。AI 编不了这个结果，跑不通就登记不上。
//
// 边界（故意收窄，不做成通用执行器）：
// · 只在宿主校验过的项目根里跑；
// · 单条命令、有长度上限（塞一整段脚本进来 = 拒跑）；
// · 有超时，到点连进程组一起杀，不留孤儿；
// · 输出截断后才回给 AI（几十万行日志会把上下文冲掉）；
// · 一组明显危险的形状直接拒跑，连子进程都不起。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export const REFUSE = 'refused'
/** 正在跑的检查进程组。宿主停插件时要一并收掉，否则 npm test 起的 node 会变孤儿 */
const alive = new Set()
export function killRunningChecks() {
  for (const pid of alive) { try { process.kill(-pid, 'SIGKILL') } catch { /* 已退出 */ } }
  alive.clear()
}
const MAX_COMMAND = 400
const MAX_OUTPUT = 4000
const DEFAULT_TIMEOUT = 120000

// 拒跑的形状。不求穷尽——这不是安全边界（插件进程本来就没有 OS 沙箱），
// 是防手滑：别让「证明一条规则」变成删文件、装东西、把输出写到项目外。
const DANGEROUS = [
  /\brm\s+-[a-z]*[rf]/i, /\bsudo\b/i, /\bchmod\s+777/i, /\bmkfs\b/i, /\bdd\s+if=/i,
  /\|\s*(sh|bash|zsh)\b/i, /\bcurl\b[^|]*\|/i, /\bwget\b[^|]*\|/i,
  />\s*\/(etc|usr|bin|sbin|var|System)\b/i, /\bshutdown\b|\breboot\b/i,
  /:\s*\(\s*\)\s*\{/, /\bnpm\s+(i|install|publish)\b/i, /\bgit\s+push\b/i
]

/**
 * @returns {Promise<{ok:boolean, code:number|null, output:string, ms:number, refused?:string, command:string}>}
 */
export async function runCheck({ cwd, command, timeoutMs = DEFAULT_TIMEOUT }) {
  const cmd = typeof command === 'string' ? command.trim() : ''
  const base = { command: cmd, code: null, ms: 0 }
  if (!cmd) return { ...base, ok: false, refused: REFUSE, output: '没给检查命令，不跑。' }
  if (cmd.length > MAX_COMMAND) return { ...base, ok: false, refused: REFUSE, output: `命令超过 ${MAX_COMMAND} 字，不跑：检查命令应该是一条能复跑的短命令（例如 npm test），不是一整段脚本。` }
  for (const re of DANGEROUS) {
    if (re.test(cmd)) return { ...base, ok: false, refused: REFUSE, output: `这条命令有破坏性或会装东西 / 推代码，不跑：${cmd}。检查命令只该读和验证，不该改变环境。` }
  }
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    return { ...base, ok: false, output: `项目目录不可用，不跑：${cwd}` }
  }

  const t0 = Date.now()
  return await new Promise((resolve) => {
    let out = '', done = false, timer = null
    // detached: 到点连进程组一起杀 —— npm test 会再起 node 子进程，只杀父的会留孤儿
    const child = spawn('/bin/sh', ['-c', cmd], { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1', NO_COLOR: '1' } })
    alive.add(child.pid)
    const take = (b) => { if (out.length < MAX_OUTPUT * 3) out += b.toString() }
    child.stdout.on('data', take); child.stderr.on('data', take)
    const finish = (code, note) => {
      if (done) return
      done = true
      clearTimeout(timer)
      alive.delete(child.pid)
      let text = out
      if (text.length > MAX_OUTPUT) text = text.slice(0, 600) + `\n…（中间 ${text.length - MAX_OUTPUT} 字已截断）…\n` + text.slice(-(MAX_OUTPUT - 600))
      resolve({ command: cmd, ok: code === 0, code, ms: Date.now() - t0, output: (note ? note + '\n' : '') + text.trim() })
    }
    timer = setTimeout(() => {
      try { process.kill(-child.pid, 'SIGKILL') } catch { try { child.kill('SIGKILL') } catch { /* 已退出 */ } }
      finish(null, `超时（${Math.round(timeoutMs / 1000)} 秒）已杀掉，按未通过处理。`)
    }, timeoutMs)
    child.on('error', (e) => finish(null, '起不来：' + e.message))
    child.on('close', (code) => finish(code))
  })
}
