// 插件清单的 `spends`：声明哪些工具会花钱（2026-10-14）。写法：`"spends": true`（全部工具）或 `"spends": ["gen_video", "upscale"]`。
// 坏值（类型不对、名字不合规）一律当没声明，但**不静默放过**——解析处会给警告，市场审核按「会花钱必须声明」把关。
const TOOL_RE = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/
export const SPENDS_MAX = 60
export function parseSpends(raw: unknown): true | string[] | undefined {
  // false（明确声明不花钱）在这里当「没有付费工具」：返回 undefined，闸门不拦。市场的硬检查另外要求显式写出（pluginPaymentAudit.ts）
  if (raw === true) return true
  if (!Array.isArray(raw)) return undefined
  const names = [...new Set(raw.filter((x): x is string => typeof x === 'string' && TOOL_RE.test(x)))].slice(0, SPENDS_MAX)
  return names.length ? names : undefined
}

/** 这个工具会不会花钱。**判定只有这一句**：主进程的付费闸（spendGate.paymentBlockFor）与手机面板那道拒绝（pluginHost 的 phonePanelRpc）共用它。 */
export function toolSpends(spends: true | string[] | undefined, toolName: string): boolean {
  return spends === true || (Array.isArray(spends) && spends.includes(toolName))
}
