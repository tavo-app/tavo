// src/main/phone/paramsAction.ts
// 手机「模型键」三个动作的取参与错误码映射（2026-10-28）：纯函数，不引 electron（server.ts 引 electron，单测进不去）。
// 判断在 session.ts 的 phoneSetParamsExternal / readPhoneParams（单测在 agentChat/phoneParams.test.ts），这里只取参、映射。
import type { I18nKey, T } from '../../shared/i18n/index.ts'
import { BRAND_ID, PARAM_MAX } from '../../shared/phoneParams.ts'
import type { SetParamsError } from '../agentChat/phoneParams.ts'
import { SID_MAX } from './chatAction.ts'

/** brands 一次最多要几个 id */
export const BRANDS_MAX = 12
const CONTROL = /[\u0000-\u001f\u007f]/
const okStr = (v: unknown): v is string => typeof v === 'string' && v.length <= PARAM_MAX && !CONTROL.test(v)

export type ParamsTarget = { sessionId: string } | { projectId: string; nodeId: string }

/** chatParams 的对象：已启动给 sessionId；没启动给 projectId + nodeId（电脑问渲染层「起会话用哪个 CLI」） */
export function parseTarget(args: Record<string, unknown>): ParamsTarget | null {
  const sid = typeof args.sessionId === 'string' && args.sessionId.length > 0 && args.sessionId.length <= SID_MAX ? args.sessionId : ''
  if (sid) return { sessionId: sid }
  const projectId = typeof args.projectId === 'string' ? args.projectId : ''
  const nodeId = typeof args.nodeId === 'string' ? args.nodeId : ''
  return projectId && nodeId && projectId.length <= SID_MAX && nodeId.length <= SID_MAX ? { projectId, nodeId } : null
}

/** setParams 取参：model / effort 原样带过去（类型、长度、清单成员资格由 decideSetParams 判，只在一处判） */
export function parseSetParams(args: Record<string, unknown>): { sid: string; patch: { model?: unknown; effort?: unknown } } | null {
  const sid = typeof args.sessionId === 'string' && args.sessionId.length > 0 && args.sessionId.length <= SID_MAX ? args.sessionId : ''
  if (!sid) return null
  return { sid, patch: { ...(args.model !== undefined ? { model: args.model } : {}), ...(args.effort !== undefined ? { effort: args.effort } : {}) } }
}

/** send（没启动那支）带的 params 的**形状检查**：字符串、≤ 200、无控制字符。清单成员资格由渲染层 startSession 按「起会话的那个 CLI」的清单判（边界在渲染层，主进程不重复判）。
 *  没带 / 两个字段都没有 = 当没带（照旧起会话） */
export function parseSendParams(v: unknown): { ok: true; params?: { model?: string; effort?: string } } | { ok: false; error: 'bad-model' | 'bad-effort' } {
  if (v === undefined) return { ok: true }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, error: 'bad-model' }
  const p = v as { model?: unknown; effort?: unknown }
  const out: { model?: string; effort?: string } = {}
  if (p.model !== undefined) {
    if (!okStr(p.model) || p.model === '') return { ok: false, error: 'bad-model' }
    out.model = p.model
  }
  if (p.effort !== undefined) {
    if (!okStr(p.effort)) return { ok: false, error: 'bad-effort' }
    out.effort = p.effort
  }
  return Object.keys(out).length ? { ok: true, params: out } : { ok: true }
}

/** brands 取参：1–BRANDS_MAX 个、形状合 BRAND_ID、去重；有一个不合格就整条拒（不悄悄丢） */
export function parseBrandIds(args: Record<string, unknown>): string[] | null {
  const ids = args.ids
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > BRANDS_MAX) return null
  const out: string[] = []
  for (const id of ids) {
    if (typeof id !== 'string' || !BRAND_ID.test(id)) return null
    if (!out.includes(id)) out.push(id)
  }
  return out
}

const ERRORS: Record<SetParamsError, { code: 400 | 403 | 404 | 409; key: I18nKey }> = {
  gone: { code: 404, key: 'errCore.phone.sessionGone' },
  'read-only': { code: 403, key: 'errCore.phone.readOnly' },
  // 409 同答卡 / 队列：请求本身没错，是这一刻的状态不让改
  busy: { code: 409, key: 'errCore.phone.paramsBusy' },
  'bad-model': { code: 400, key: 'errCore.phone.paramsBadModel' },
  'bad-effort': { code: 400, key: 'errCore.phone.paramsBadEffort' }
}

/** 错误码 → HTTP 码 + 回包（error = 电脑界面语言的人话，reason = 机读码，iOS 按它换自己的词条） */
export function paramsErrorReply(error: SetParamsError, t: T): { code: 400 | 403 | 404 | 409; body: { error: string; reason: SetParamsError } } {
  const e = ERRORS[error]
  return { code: e.code, body: { error: t(e.key), reason: error } }
}
