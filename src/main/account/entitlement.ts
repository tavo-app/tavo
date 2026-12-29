import { isEntDenyCode, type EntDenyCode } from '../../shared/tunnelEntitlement.ts'

export interface RelayEntitlement {
  allowed: boolean
  /** allowed=false 时的原因，界面按它显示 */
  reason?: EntDenyCode
  /** 给隧道服务器的权益令牌；没有就不发 */
  token?: string
}

/** 现在：永远放行、没有令牌。`packaged` 由调用方传 `app.isPackaged`（本文件零 electron）；缺省按正式包算（失败关闭）。 */
export function relayEntitlement(packaged = true): RelayEntitlement {
  // **只给验收用**：隔离验证实例（EAS_VERIFY=1 且未打包）里可以用 EAS_VERIFY_RELAY_DENY=<代码> 模拟「被拒」，
  // 好在没有订阅系统的现在，也能真机看到界面上被拒时的文案（scripts/verify-relay-gate.mjs）。
  // 正式包里带了这两个变量也走不到（03b「验收开关必须判 !app.isPackaged」）
  const sim = process.env.EAS_VERIFY === '1' && !packaged ? process.env.EAS_VERIFY_RELAY_DENY : undefined
  if (isEntDenyCode(sim)) return { allowed: false, reason: sim }
  return { allowed: true }
}

const listeners = new Set<() => void>()

/** 订阅状态变了就调（目前没有调用方，因为还没有订阅）。 */
export function notifyRelayEntitlementChanged(): void {
  for (const f of listeners) {
    try {
      f()
    } catch {
      /* 一个监听者出错不能挡住别的 */
    }
  }
}

/** 订阅「权益变了」。返回取消函数。 */
export function onRelayEntitlementChanged(f: () => void): () => void {
  listeners.add(f)
  return () => listeners.delete(f)
}
