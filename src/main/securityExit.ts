// `/usr/bin/security find-generic-password` 的退出结果怎么理解（2026-11-26，首启 A 期 F8）。
// 零 import：quotaApi 与 node --test 共用。
//
//   ok       没出错
//   missing  没有这一项（44：没登录过 Claude Code / 条目被删）或别的说不清的失败 —— 安静当没有，下次照常再试
//   denied   用户在 macOS 的钥匙串授权框里点了拒绝（128），或框弹出来 120 秒没人理、被我们杀掉（killed）——
//            当成「这次别问了」：quotaStore 把额度扣回「已同意，还没读取」，直到他再点「读取」。不这么做的话每轮对话都重弹一次框
//   locked   钥匙串锁着、当时不许弹框（退出码 36 / 51）——
//            不是用户说了不，只在内存里退避 10 分钟，不写盘、不改放行状态
export type SecurityExit = 'ok' | 'missing' | 'denied' | 'locked'

export function classifySecurityExit(e: { code?: number | string | null; killed?: boolean } | null): SecurityExit {
  if (!e) return 'ok'
  if (e.killed) return 'denied'
  if (e.code === 44) return 'missing'
  if (e.code === 128) return 'denied'
  if (e.code === 36 || e.code === 51) return 'locked'
  return 'missing'
}
