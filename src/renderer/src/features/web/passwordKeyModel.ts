// 网页节点地址栏钥匙按钮的纯规则（阶段 D，设计稿「引导的几个状态」）：来源状态 → 弹层显示哪句、给哪几个按钮；
// 填充结果 → 提示哪句。界面在 PasswordKey.tsx（文件名不能叫 passwordKey.ts：macOS 不分大小写，会和它撞），主进程在 src/main/web/passwordFill.ts。

export type PwStatus = 'ready' | 'not-installed' | 'not-enabled' | 'need-account' | 'unsupported' | 'error' | 'loading'
export type PwAction = 'download' | 'open1p' | 'retry' | 'connect'
export type PwTextKey = 'web.pw.none' | 'web.pw.notInstalled' | 'web.pw.notEnabled' | 'web.pw.needAccount' | 'web.pw.error' | 'web.pw.loading'
export type FillResult = { ok: true } | { ok: false; reason: 'stale' | 'no-field' | 'denied' }

export function keyPanelOf(status: PwStatus, accounts: number): { text: PwTextKey | null; actions: PwAction[]; list: boolean; input: boolean } {
  switch (status) {
    case 'ready': return accounts > 0 ? { text: null, actions: [], list: true, input: false } : { text: 'web.pw.none', actions: [], list: false, input: false }
    case 'not-installed': return { text: 'web.pw.notInstalled', actions: ['download'], list: false, input: false }
    case 'not-enabled': return { text: 'web.pw.notEnabled', actions: ['open1p', 'retry'], list: false, input: false }
    case 'need-account': return { text: 'web.pw.needAccount', actions: ['connect'], list: false, input: true }
    case 'loading': return { text: 'web.pw.loading', actions: [], list: false, input: false }
    default: return { text: 'web.pw.error', actions: ['retry'], list: false, input: false }
  }
}

/** 弹层标题里的网站名（主机 + 非默认端口）；只当文字显示 */
export function hostOfAddr(addr: string): string {
  try { return new URL(addr).host } catch { return '' }
}

export function fillMessageKey(r: FillResult): 'web.pw.stale' | 'web.pw.noField' | 'web.pw.denied' | null {
  if (r.ok) return null
  return r.reason === 'stale' ? 'web.pw.stale' : r.reason === 'no-field' ? 'web.pw.noField' : 'web.pw.denied'
}

/** 探测戳：每次整页换页 invalidate 一次；探测发出时 stamp，回来时 isCurrent 不对就丢掉。
 *  只比 guestId 不够：同一个 guest 里页面 A 的探测晚回来，会把页面 B（可能是 http）的钥匙点亮（审查 I3） */
export function createProbeGate(): { stamp(): number; invalidate(): void; isCurrent(s: number): boolean } {
  let seq = 0
  return { stamp: () => seq, invalidate: () => { seq++ }, isCurrent: (s) => s === seq }
}
