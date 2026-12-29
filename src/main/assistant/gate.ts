// 收录闸门（设计 4.3，2026-10-22 起按 D14A「无感记忆」）：候选进来先过这里，决定「拒绝 / 直接生效 / 进待审」。
//
// 四关里**这里只做前三关的机械部分**：
//   ① 安全：含密钥、口令、证件号 → 整条拒绝（只允许存「密钥柜里叫什么名字」）
//   ② 来源：这段对话读过外部内容（网页 / 插件返回）→ 只进待审，防投毒（用户明确让记也一样）
//   ③ 形状：类型要认识、标题正文不能空、不能超预算
//   敏感：像健康 / 财务 / 证件这类内容 → 进待审，宁可多拦；用户明确说了「记住」（explicit）的照样直接存
//   其余（含偏好类 user / feedback）→ 直接生效（D14A 取代了 D6A「偏好类一律确认」）
// 第 3、4 关的「价值 / 证据」（该不该长期记）是语义判断，由模型在整理阶段（P1）提议、宿主校验，不在这里。
//
// 返回给模型的话（message）要能让它自己纠正：说清哪里不对、怎么改。

import { MEMORY_BUDGET, MEMORY_TYPES, type MemoryType } from '../../shared/assistantMemory.ts'

export interface Candidate { type: MemoryType; title: string; body: string }
export type GateRoute = 'saved' | 'pending'
export type GateRefuseCode = 'type' | 'empty' | 'too-large' | 'secret'
export type GateResult =
  | { ok: true; route: 'saved' }
  | { ok: true; route: 'pending'; reason: 'external' | 'sensitive' }
  | { ok: false; code: GateRefuseCode; message: string }

// 敏感（不拒绝，进待审）：健康、财务、证件。只收「说的就是这件事」的词，别收单字（「药监局」不算，「吃药」算）
const SENSITIVE_PATTERNS: RegExp[] = [
  /确诊|诊断|病历|病史|处方|吃药|服药|用药|药物|过敏|手术|住院|体检|化疗|抑郁|焦虑症|心理咨询|心理治疗|怀孕|孕期|流产|艾滋|HIV|癌症|肿瘤|糖尿病|高血压/i,
  /工资|薪资|薪水|月薪|年薪|收入证明|存款|余额|贷款|房贷|车贷|负债|欠款|信用卡|银行卡|银行账户|股票持仓|理财产品/,
  /身份证|护照|驾驶证|驾照|社保号|社保卡|户口本|签证/,
  /\b(diagnos\w*|prescription|medication|allerg\w*|surgery|pregnan\w*|therapy|depression|salary|income|bank account|credit card|mortgage|debt|passport|social security)\b/i,
  // 13–19 位连续数字：像银行卡号
  /(?<!\d)\d{13,19}(?!\d)/
]

export function looksSensitive(text: string): boolean {
  return SENSITIVE_PATTERNS.some((re) => re.test(text))
}

// 记忆闸门（containsSecret）和读回别的对话 / 协同板 / 待办时的遮挡（redactSecrets）用的是这同一份。
// 键名那条前面不能用 \b：`_` 算单词字符，DB_PASSWORD= / GITHUB_TOKEN= / OPENAI_API_KEY= 的 `_` 后面 \b 不成立，
// JSON 的 "password": 也因为引号挡在键名和冒号之间认不出（审查 R2）。改成「前面不是字母数字」+ 可带一段 `XXX_` 前缀 + 键名两边可带引号；
// 值仍要 ≥6 个非空白字符（引号算在里面）。SECRET_KEY / AWS_SECRET_ACCESS_KEY / PRIVATE_KEY 这几个常见键名也认。
// 银行卡号 / 邮箱 / 手机号不在这里：会把正常内容遮得太多（敏感词那边按「进待审」处理银行卡号样的数字）。
const SECRET_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bBearer\s+[A-Za-z0-9._-]{20,}/i,
  /(?<![A-Za-z0-9])["']?(?:[A-Za-z0-9]+_)?(?:password|passwd|pwd|secret(?:[_-]?(?:access[_-]?)?key)?|private[_-]?key|token|api[_-]?key)["']?\s*[=:]\s*\S{6,}/i,
  /(密码|口令|密钥)\s*[：:=]\s*\S{6,}/,
  // 常见服务的令牌样子（审查 R2）：JWT、Google API key、Slack、Stripe、GitLab、npm
  /(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
  /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35}/,
  /(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,}/,
  /(?<![A-Za-z0-9])[rs]k_(?:live|test)_[A-Za-z0-9]{16,}/,
  /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{20,}/,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36,}/,
  // 18 位居民身份证号
  /(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/
]

/** 长度 ≥40、同时含大写 / 小写 / 数字的连续串（不含 `/`，免得把长路径当密钥）：像 base64 / 哈希 / 随机令牌 */
function looksLikeToken(text: string): boolean {
  for (const m of text.matchAll(/[A-Za-z0-9+_-]{40,}/g)) {
    const s = m[0]
    if (/[A-Z]/.test(s) && /[a-z]/.test(s) && /\d/.test(s)) return true
  }
  return false
}

export function containsSecret(text: string): boolean {
  return SECRET_PATTERNS.some((re) => re.test(text)) || looksLikeToken(text)
}

/** 把密钥 / 令牌样式的片段换成「[已遮]」（读回别的对话内容时用）。模式同 containsSecret，另加长随机串 */
export function redactSecrets(text: string): string {
  let out = text.replace(/-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|$)/g, '[已遮]') // i18n-allow: 工具结果里的占位
  for (const re of SECRET_PATTERNS) out = out.replace(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'), '[已遮]') // i18n-allow: 工具结果里的占位
  return out.replace(/[A-Za-z0-9+_-]{40,}/g, (m) => (/[A-Z]/.test(m) && /[a-z]/.test(m) && /\d/.test(m) ? '[已遮]' : m)) // i18n-allow: 工具结果里的占位
}

/** ctx.external：这段对话读过外部内容；ctx.explicit：用户明确说了「记住」（只放行敏感内容，放行不了外部来源） */
export function screenCandidate(c: { type: unknown; title: unknown; body: unknown }, ctx: { external: boolean; explicit?: boolean }): GateResult {
  if (typeof c.type !== 'string' || !(MEMORY_TYPES as readonly string[]).includes(c.type)) {
    return { ok: false, code: 'type', message: `type 必须是 ${MEMORY_TYPES.join(' / ')} 之一。` } // i18n-allow: 回给 AI 的错误
  }
  const title = typeof c.title === 'string' ? c.title.trim() : ''
  const body = typeof c.body === 'string' ? c.body.trim() : ''
  if (!title || !body) return { ok: false, code: 'empty', message: '标题和正文都不能为空：标题一句话概括，正文写一两句事实（feedback / project 再跟「为什么」「怎么用」各一行）。' } // i18n-allow: 回给 AI 的错误
  if (Array.from(title).length > MEMORY_BUDGET.titleChars) {
    return { ok: false, code: 'too-large', message: `标题最多 ${MEMORY_BUDGET.titleChars} 个字，请精简。` } // i18n-allow: 回给 AI 的错误
  }
  if (Buffer.byteLength(body, 'utf8') > MEMORY_BUDGET.entryBytes) {
    return { ok: false, code: 'too-large', message: `正文最多 ${MEMORY_BUDGET.entryBytes} 字节（约 500 个汉字），请精简，只留「以后每次都该知道」的那一句。` } // i18n-allow: 回给 AI 的错误
  }
  if (containsSecret(title) || containsSecret(body)) {
    return { ok: false, code: 'secret', message: '内容里像是含有密钥 / 口令 / 证件号，已拒绝记录。想让我以后找得到它，只记它在密钥柜里叫什么名字（例如 OPENAI_API_KEY），不要记值。' } // i18n-allow: 回给 AI 的错误
  }
  if (ctx.external) return { ok: true, route: 'pending', reason: 'external' }
  if (!ctx.explicit && (looksSensitive(title) || looksSensitive(body))) return { ok: true, route: 'pending', reason: 'sensitive' }
  return { ok: true, route: 'saved' }
}
