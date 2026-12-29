import type { SecretsStatus } from '../../../../shared/types'

/** 密钥柜状态的共享轮询：几处同时要看（AI 索要密钥的弹窗里就嵌着一个 VaultGate），也只有一个每秒一次的查询。
 *  没人看就停。锁定倒计时要逐秒走，主进程没有推这个，所以是轮询。 */
const EVERY_MS = 1000
const watchers = new Set<(status: SecretsStatus) => void>()
let timer = 0

function pull(): void {
  // 查不到就保持原样，下一秒再查
  void window.api.secrets.status().then((status) => { for (const watch of [...watchers]) watch(status) }, () => {})
}

export function watchVaultStatus(watch: (status: SecretsStatus) => void): () => void {
  watchers.add(watch)
  if (watchers.size === 1) timer = window.setInterval(pull, EVERY_MS)
  return () => {
    if (watchers.delete(watch) && watchers.size === 0) window.clearInterval(timer)
  }
}
