// 插件市场的支付类硬检查（2026-10-14）：上架前每个包都要过，不过就不让发布。纯函数，发布脚本 / 打包脚本 / 单测共用。
//
// 规矩（为什么：付费闸门 main/secrets/spendGate.ts 只认插件清单里的 `spends` 声明，没声明的付费工具宿主拦不住，所以「声明」必须在上架时强制）：
//   R1 清单必须**显式**写 `spends`：`true`（全部工具都花钱）/ 非空工具名数组 / `false`（明确声明不花钱）。缺了 = 不让上架。
//   R2 `spends` 的写法必须合法（数组里的名字合规、不能是别的类型）。
//   R3 声明 `false` 却在代码里发现支付通道的强信号（支付渠道 SDK / 域名 / 付费 API）= 自相矛盾，不让上架。
//   R4 例外只有一条路：`scripts/plugin-payment-waivers.json` 里有「插件名 + 版本 + 理由」且 reviewer 在提交里看过——不是环境变量、不是命令行开关。
// 这是机器检查，不替代人审：强信号只抓明显的支付渠道，抓不到的靠「作者显式声明 + 人审」。
import { parseSpends } from './pluginSpends.ts'

export interface AuditFile { path: string; text: string }
export interface AuditFinding { rule: 'R1' | 'R2' | 'R3'; message: string }
export interface PaymentWaiver { name: string; version: string; reason: string }
export interface AuditResult { ok: boolean; findings: AuditFinding[]; signals: string[]; waived?: PaymentWaiver }

/** 代码里的支付强信号（只看 js / mjs / cjs / ts / plugin.json；文档、数据、词库不看，避免「付费」二字的词库误伤） */
export const PAYMENT_SIGNALS: { id: string; re: RegExp }[] = [
  { id: 'alipay', re: /alipay|支付宝/i },
  { id: 'wechatpay', re: /wechat[\s_-]?pay|wxpay|微信支付/i },
  { id: 'stripe', re: /\bstripe\b|api\.stripe\.com/i },
  { id: 'paypal', re: /paypal/i },
  { id: 'payment-intent', re: /payment[_-]?intent|checkout[_./-]?session/i },
  { id: 'lovart', re: /lovart/i },
  { id: 'apple-iap', re: /storekit|in[_-]?app[_-]?purchase/i }
]
const CODE_RE = /\.(?:m?js|cjs|ts)$|(?:^|\/)plugin\.json$/

export function auditPluginPayment(input: { manifest: unknown; files: AuditFile[]; waivers?: PaymentWaiver[] }): AuditResult {
  const findings: AuditFinding[] = []
  const m = (input.manifest && typeof input.manifest === 'object' && !Array.isArray(input.manifest) ? input.manifest : {}) as Record<string, unknown>
  const name = typeof m.name === 'string' ? m.name : ''
  const version = typeof m.version === 'string' ? m.version : ''
  const raw = m.spends
  // R1 / R2
  let declared: 'free' | 'paid' | null = null
  if (raw === undefined) findings.push({ rule: 'R1', message: '清单缺少 spends 声明：必须显式写 "spends": true / ["工具名"] / false（false = 明确声明不会花钱）。' })
  else if (raw === false) declared = 'free'
  else if (parseSpends(raw) !== undefined) {
    declared = 'paid'
    const parsed = parseSpends(raw)
    if (Array.isArray(raw) && Array.isArray(parsed) && parsed.length !== raw.length) findings.push({ rule: 'R2', message: 'spends 数组里有不合规或重复的工具名。' })
  } else findings.push({ rule: 'R2', message: 'spends 只能是 true、非空工具名数组或 false。' })
  // R3：信号
  const signals: string[] = []
  for (const f of input.files) {
    if (!CODE_RE.test(f.path)) continue
    for (const s of PAYMENT_SIGNALS) if (s.re.test(f.text) && !signals.includes(s.id)) signals.push(s.id)
  }
  if (declared === 'free' && signals.length) findings.push({ rule: 'R3', message: `声明不花钱（spends:false），但代码里出现支付通道信号：${signals.join('、')}。改成 spends:true / 点名工具，或让 reviewer 在 plugin-payment-waivers.json 登记豁免。` })
  const waiver = input.waivers?.find((w) => w.name === name && w.version === version && w.reason.trim().length >= 8)
  if (findings.length && waiver) return { ok: true, findings, signals, waived: waiver }
  return { ok: findings.length === 0, findings, signals }
}
