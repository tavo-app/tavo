
/** 失败分类。界面按它摆按钮，**不要去匹配 message 里的中文**。
 *  · model-unsupported —— 账号用不了这个模型（摆「换模型」）
 *  · route-timeout     —— Codex 工作区路由超时（摆「重试」）
 *  · network           —— 连接 / 超时 / 服务暂时不可用（摆「重试」）
 *  · quota             —— 账号额度用完（摆「重试」；能换 agent 的对话另有「换 X 接着答」）。一时的限流不算
 *  · other             —— 其他：通用一句 + 可展开的脱敏原文 + 「重试」 */
export type TurnFailureCause = 'model-unsupported' | 'route-timeout' | 'network' | 'quota' | 'other'

export interface TurnFailure {
  cause: TurnFailureCause
  /** 出问题的模型名（只在 model-unsupported 时有，已过字符白名单） */
  model?: string
  /** 脱敏、截断后的原始报错，界面放在可展开的「原始报错」里。**只有 other 与 quota 类带**（会随历史落盘） */
  detail?: string
}

/** 展开区最多显示多少字。原文可能是一整段服务端 JSON，没人会读完。 */
export const MAX_FAILURE_DETAIL = 600

const MODEL_NAME = /^[A-Za-z0-9][\w.\-:/@]{0,79}$/

/** 桥（codex-task-error.mjs codexTaskFailureKind）报来的类别里，属于「连不上 / 等不到」的那几种 */
const NETWORK_KINDS = new Set(['rpc-timeout', 'goal-read-timeout'])
/** 不该出失败卡片的类别：登录有专门的「去登录」入口；取消是用户自己按的停 */
const SKIP_KINDS = new Set(['authentication', 'cancelled'])

const AUTH = /\b401\b|unauthori[sz]ed|authentication[_\s-]?error|\bunauthenticated\b|not logged in|login required/i
const NETWORK = /timed? ?out|timeout|stream disconnected|error sending request|connection (?:reset|refused|closed|error)|network|\bdns\b|ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|socket hang up|service unavailable|bad gateway|gateway timeout|\b50[234]\b|overloaded|at capacity|temporarily unavailable/i
const ROUTE = /workspace routing discovery timed out/i
const MODEL_UNSUPPORTED = /model\b[\s\S]{0,120}\b(?:is not supported|not supported|unsupported|does not exist|not found|not available|is not available)|model_not_found|unsupported[_\s]model|invalid[_\s]model/i
/** 额度用完。只认明说「用完 / 到上限」的，不认 429 / rate limit 这种过一会儿就好的限流。
 *  两家的原文没有拿真账号撞出来核过：Codex 的 usage_limit_reached 与 "hit your usage limit"、Claude 的 "hit your limit" / "usage limit reached" 是公开写法 */
const QUOTA = /hit your (?:[\w-]+ )?(?:usage )?limit|(?:usage|weekly|session|5-hour) limit reached|usage_limit_reached|insufficient_quota|exceeded your current quota|out of (?:usage )?credits|credit balance is too low/i
/** 「这个模型要更新版本的 Codex」不是账号问题，换模型不对症 —— 留给 friendlyCliError 那句升级提示 */
// omp 走 Google 账号的 Cloud Code Assist 时，所选模型在该账号下不存在会回 404 NOT_FOUND（正文里没有 model 字样）
const MODEL_NOT_FOUND_404 = /cloud code assist api error \(404\)/i
const NEEDS_UPGRADE = /requires a newer version of Codex/i

/** 服务端错误常是一整段 JSON 字符串（rollout / app-server 都原样转）。抽出「状态 类型: 消息」。 */
function readableOf(raw: string): string {
  const start = raw.indexOf('{')
  if (start >= 0) {
    try {
      const data = JSON.parse(raw.slice(start)) as Record<string, unknown>
      const inner = (data?.error && typeof data.error === 'object' ? data.error : data) as Record<string, unknown>
      const message = typeof inner?.message === 'string' ? inner.message : ''
      if (message) {
        const status = typeof data.status === 'number' ? String(data.status) : ''
        const type = typeof inner.type === 'string' ? inner.type : ''
        const head = [status, type].filter(Boolean).join(' ')
        return head ? `${head}: ${message}` : message
      }
    } catch { /* 不是 JSON，按纯文本处理 */ }
  }
  return raw
}

/** 私钥正文整块打掉（PEM / PuTTY / age）。结尾被截掉的也认；只提到「BEGIN PRIVATE KEY」这几个字的普通文字不动 */
export function maskKeyBlocks(raw: string): string {
  return raw
    .replace(/(-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----)(?:[\s\S]{0,20000}?-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|[A-Za-z0-9+/=:,\\\s-]{60,})/g, '***')
    .replace(/PuTTY-User-Key-File-\d+:[\s\S]{0,600}?Private-Lines:[A-Za-z0-9+/=:\\\s-]*/g, '***')
    .replace(/AGE-SECRET-KEY-1[A-Z0-9]{40,}/g, '***')
}

/** 只打码「一看就是密钥」的部分：私钥正文、网址查询串、Bearer、key=value、sk-、JWT。换行、路径、提交号都不动 —— 给要保留原样可读的地方用（换 agent 的交接内容） */
export function maskSecrets(raw: string): string {
  return maskKeyBlocks(raw)
    .replace(/(https?:\/\/[^\s"'<>)?#]+)[?#][^\s"'<>)]*/gi, '$1?…')
    .replace(/\bBearer\s+[^\s"',;]+/gi, 'Bearer ***')
    .replace(/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|passwd|authorization|cookie|session[_-]?id)(["']?\s*[:=]\s*["']?)[^\s"',;&]+/gi, '$1$2***')
    .replace(/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, '***')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '***')
}

/** 去掉可能的敏感信息再截断：网址只留到路径（查询串里常带 token）、各类密钥 / 令牌 / 邮箱打码、
 *  用户主目录换成 ~。宁可多打码，展开区是给人判断「大概哪里错了」的，不是给人复制密钥的。 */
export function redactFailureDetail(raw: string, max = MAX_FAILURE_DETAIL): string {
  let s = readableOf(String(raw ?? '')).replace(/\s+/g, ' ').trim()
  s = maskSecrets(s)
    .replace(/\b[A-Za-z0-9+/_-]{32,}={0,2}/g, '***')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '***@***')
    .replace(/\/(?:Users|home)\/[^/\s"']+/g, '~')
    .replace(/[A-Za-z]:\\Users\\[^\\\s"']+/g, '~')
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}

function modelOf(raw: string, fallback?: string): string | undefined {
  const named = raw.match(/The '([^']+)' model/i)?.[1]
    ?? raw.match(/model[\s:=]+[`'"]([^`'"]+)[`'"]/i)?.[1]
  const pick = [named, fallback].find((m): m is string => typeof m === 'string' && MODEL_NAME.test(m))
  return pick
}

/**
 * 判类。返回 undefined = 不出失败卡片（登录失效、用户取消 —— 它们各有自己的提示路径）。
 *
 * @param input.native   原生错误原文（桥转来的；裸 exec 路径就是 turn.failed 的 message）
 * @param input.kind     桥报的类别（codexTaskFailureKind），没有就是裸 exec / 进程退出路径
 * @param input.model    这一轮实际用的模型（桥从 thread/start 拿到的），原文里没写模型名时兜底
 * @param input.message  已经给出的那句提示（没有原文时作为展开区内容）
 */
export function classifyTurnFailure(input: { native?: string; kind?: string; model?: string; message?: string }): TurnFailure | undefined {
  const native = typeof input.native === 'string' ? input.native : ''
  const kind = typeof input.kind === 'string' ? input.kind : ''
  if (SKIP_KINDS.has(kind)) return undefined
  const source = native || input.message || ''
  if (!kind && AUTH.test(source)) return undefined
  if (kind === 'workspace-routing-timeout' || ROUTE.test(native)) return { cause: 'route-timeout' }
  if (native && !NEEDS_UPGRADE.test(native) && (MODEL_UNSUPPORTED.test(readableOf(native)) || MODEL_NOT_FOUND_404.test(native))) {
    const model = modelOf(native, input.model)
    return { cause: 'model-unsupported', ...(model ? { model } : {}) }
  }
  if (QUOTA.test(source)) return { cause: 'quota', detail: redactFailureDetail(source) } // 原文里常写着几点恢复
  if (NETWORK_KINDS.has(kind) || (native && NETWORK.test(native))) return { cause: 'network' }
  // 只有「其他」带脱敏原文：前三类一句话就说清了，原文既没用、又多一份落盘（失败卡片随历史存）
  return source ? { cause: 'other', detail: redactFailureDetail(source) } : { cause: 'other' }
}
