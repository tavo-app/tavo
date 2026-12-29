// 起监听：**先试上次的端口**，被占用（或没权限）就退回让系统挑一个。
// 为什么要复用（2026-10-02，iOS App 第 1 期）：app 记住的局域网地址里带端口，电脑每次启动都换端口的话，
// 重启后同一个 Wi-Fi 下也连不上，只能绕隧道。第一次仍是系统随机挑的（不容易被同网段扫到的初衷不变），之后保持稳定。
// **只换端口，不换地址** —— host 由调用方传入（选定的局域网 IP），绝不绑 0.0.0.0（03 护栏）。
// 端口被占用是异步的 'error' 事件，不是 listen() 抛异常，所以不能用 try/catch 判
//
// **失败要告诉调用方**（2026-11-27，局域网口按需跟随）：原来监听失败只打一行日志。换网络的那一刻新地址可能还没就绪
//（EADDRNOTAVAIL），调用方不知道失败，就会卡在「以为开了、其实没开」的半开状态。现在 onFail 回调一次，由调用方收拾、下一轮重来。
// 只有「端口被占 / 没权限」才换端口重试；别的错误（地址不是本机的……）换端口也没用，直接失败。
// 绑上之后把这里挂的 error 监听摘干净——之后运行期的错误归调用方自己挂的监听管，不在这里悄悄吞掉。
//
// **一次调用只出一个结果**（成功一次，或失败一次）。Node 的 listen(…, cb) 是用 once('listening', cb) 挂回调的，listen 失败时不摘：
// 换端口再 listen 一次，前一次挂的回调还在，成功时会跟着再跑一遍。调用方在成功回调里留痕、推状态，跑两遍就是同一次打开记两条。
// **没给地址不监听**：Node 遇到空地址会绑到所有地址上。调用方（server.ts 的 openLan）有白名单挡着，这里再挡一道。
import type { Server } from 'node:net'

export function listenPreferred(
  srv: Server,
  host: string,
  preferred: number | undefined,
  onBound: (port: number) => void,
  onFail?: (e: NodeJS.ErrnoException) => void
): void {
  let settled = false
  const failed = (e: NodeJS.ErrnoException): void => {
    if (settled) return
    settled = true
    console.error('[phone] 监听失败', e)
    onFail?.(e)
  }
  if (typeof host !== 'string' || !host.trim()) {
    failed(Object.assign(new Error('listen: no host'), { code: 'ENOHOST' }))
    return
  }
  const bound = (): void => {
    if (settled) return
    settled = true
    srv.removeListener('error', onErr)
    srv.removeListener('error', failed)
    const a = srv.address()
    onBound(typeof a === 'object' && a ? a.port : 0)
  }
  const onErr = (e: NodeJS.ErrnoException): void => {
    if (preferred && (e.code === 'EADDRINUSE' || e.code === 'EACCES')) {
      // 上一次 listen 挂的那个成功回调还在（Node 不摘）；这次成功时两个都会跑，靠上面的 settled 只认第一个
      srv.once('error', failed)
      srv.listen(0, host, bound)
    } else failed(e)
  }
  srv.once('error', onErr)
  srv.listen(preferred && preferred > 0 && preferred < 65536 ? preferred : 0, host, bound)
}
