// Jev 就地判断（右键「用 Jev 判断…」）的主进程编排。pluginHost.ts 的 `jev:judge` handler 只负责
// 把 electron / registry / 对话框注入进来；这里不 import electron，便于单测。
//
// 红线（03b「Jev 就地判断」）：
// · 只接主窗口主框架（trusted 由调用方按 BrowserWindow.fromWebContents + senderFrame===mainFrame 判）
// · 不信渲染层：主进程再做一次题目校验、密钥格式检测（只按格式，不读密钥柜）、长度检查；超长直接拒绝，绝不截断
// · 发送必经 approveJevDecision（原生确认、16KB、一次批准一次调用、前后 valid()），带 authorizationGeneration
// · 返回值只有 {ok:true,data} / {ok:false,code,message?}，异常原文不进渲染层；结果只用于展示
import { approveJevDecision } from './jevDecisionConsent.ts'
import {
  checkJudgeRequest, judgeGate, toolNameFor, approvalBytes, JEV_APPROVAL_BYTE_LIMIT,
  type JevAvailability, type JevCapability, type JevJudgeRequest, type JevJudgeResult, type JevPanelGateState
} from '../../shared/jevInplace.ts'

const CAPABILITIES: readonly JevCapability[] = ['custom', 'triage', 'docs', 'eval', 'route']

export interface JevPluginLike {
  name: string
  enabled?: boolean
  requirements?: { capabilities?: string[] }
}

export interface JevPanelState extends JevPanelGateState { generation: number }

export interface JevJudgeDeps<H> {
  /** 主窗口主框架才为真 */
  trusted: () => boolean
  /** findPlugin('eas:jev') + 开关 + v2 判定（与 jevAvailabilityOf 同口径） */
  availability: () => JevAvailability
  acquire: (ref: string) => Promise<H>
  release: (ref: string) => void
  panelState: (h: H) => Promise<JevPanelState>
  /** 连接仍是同一个、进程活着、插件没被关 */
  live: (h: H) => boolean
  /** 原生确认框；preview 由 approveJevDecision 生成 */
  confirm: (preview: string) => Promise<boolean>
  /** 经 toolActivity.track 包住的 tools/call */
  call: (h: H, params: unknown, toolName: string) => Promise<unknown>
  uuid: () => string
}

export function jevAvailabilityOf(info: JevPluginLike | undefined, enabled: boolean, v2: (info: JevPluginLike) => boolean): JevAvailability {
  if (!info) return { installed: false, enabled: false, v2: false }
  return { installed: true, enabled: enabled && info.enabled !== false, v2: v2(info) }
}

/** 请求本身的复查（不依赖插件进程）。null = 通过 */
export function checkInplaceRequest(raw: unknown): null | 'invalid' | 'secret' | 'too-long' {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'invalid'
  const req = raw as JevJudgeRequest
  if (!CAPABILITIES.includes(req.capability)) return 'invalid'
  const checked = checkJudgeRequest(req)
  if (checked) return checked
  // approveJevDecision 的整包 16KB 上限：字节算法与常量在 shared/jevInplace.ts，浮层同用一份（中文 1 字 = 3 字节）
  if (approvalBytes(req) > JEV_APPROVAL_BYTE_LIMIT) return 'too-long'
  return null
}

function errorTextOf(result: unknown): string | undefined {
  const content = (result as { content?: unknown })?.content
  if (!Array.isArray(content)) return undefined
  const text = content.map((c) => (c && typeof c === 'object' && (c as { type?: unknown }).type === 'text' ? String((c as { text?: unknown }).text ?? '') : '')).join('\n').trim()
  return text ? text.slice(0, 500) : undefined
}

export async function runJevJudge<H>(raw: unknown, deps: JevJudgeDeps<H>): Promise<JevJudgeResult> {
  if (!deps.trusted()) return { ok: false, code: 'unavailable' }
  const avail = deps.availability()
  if (!avail.installed || !avail.enabled || !avail.v2) return { ok: false, code: 'unavailable' }
  const bad = checkInplaceRequest(raw)
  if (bad) return { ok: false, code: bad }
  const req = raw as JevJudgeRequest
  // 只取白名单字段，渲染层多塞的键不进 approveJevDecision
  const params = { name: toolNameFor(req.capability), arguments: { state: req.state, questions: req.questions } }
  const ref = 'jev-inplace:' + deps.uuid()
  try {
    let h: H
    try { h = await deps.acquire(ref) } catch { return { ok: false, code: 'unavailable' } }
    const before = await deps.panelState(h)
    const gate = judgeGate(before, req.capability)
    if (gate) return { ok: false, code: gate }
    let cancelled = false
    let approved: Awaited<ReturnType<typeof approveJevDecision>>
    try {
      approved = await approveJevDecision(params, {
        valid: () => deps.live(h),
        confirm: async (preview) => {
          const ok = await deps.confirm(preview)
          if (!ok) cancelled = true
          return ok
        }
      })
    } catch {
      return { ok: false, code: cancelled ? 'cancelled' : 'failed' }
    }
    const after = await deps.panelState(h)
    const gateAfter = judgeGate(after, req.capability)
    if (gateAfter) return { ok: false, code: gateAfter }
    if (after.generation !== before.generation) return { ok: false, code: 'failed' }
    const result = await deps.call(h, { ...approved, authorizationGeneration: before.generation }, params.name)
    if ((result as { isError?: boolean })?.isError) return { ok: false, code: 'failed', message: errorTextOf(result) }
    return { ok: true, data: (result as { structuredContent?: unknown })?.structuredContent ?? null }
  } catch {
    return { ok: false, code: 'failed' }
  } finally {
    deps.release(ref)
  }
}
