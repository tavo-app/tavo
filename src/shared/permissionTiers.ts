// 权限档位（2026-11-18）：把散在各处、真正决定「AI 能动多少」的几项收成「谨慎 / 标准 / 放开」三档，
// 每档对应一组取值；选档之后每项还能单独调，调完和哪档都不一样就是「自定义档」。
//
// ── 三条规矩 ─────────────────────────────────────────────────────────────
// 1. **档位不单独存，从取值反推（tierOf）。** 只存三个真实取值，没有第二份状态
//    （03b「首启选择」那条「只许一份状态」的同一口径）。好处：把自定义值逐项改回和某档一致时，
//    自动变回那一档，不会出现「明明和标准一模一样却还叫自定义」。
// 2. **只收真正随档位变的项。** 付费授权口令是独立硬闸，任何档位都不碰它（03b 付费授权）；
//    匿名统计、手机远程、云执行源码外发也不随档位 —— 它们各自单独决定，不在 PermissionValues 里。
// 3. **显式切档不套「不往松里拧」。** `ompApprovalFor` 里保留 always-ask 的那条规矩是给**隐式派生**的：
//    改了权限档、审批档悄悄跟着变时，不能把用户调严的拧松。档位页不一样 —— 每项改动先列成差异、
//    用户点「应用」才生效，点「标准」就该得到标准档；套了那条规矩，点完「标准」反而显示成「自定义」。
//
// 本文件只依赖同样零依赖的 firstRunChoice.ts（主进程、渲染层、node --test 三处共用）。
import { codexSandboxFor, type ChatPermission } from './firstRunChoice.ts'

/** Codex 启动页沙箱。**只对 Codex 生效**（startupSandboxParams 第一行就是 cli !== 'codex' 返回空）。 */
export type SandboxLevel = 'read-only' | 'workspace-write' | 'danger-full-access'
/** TAVO harness（omp）的工具审批档，唯一真相在 omp-setup.json 的 approvalMode。 */
export type OmpApproval = 'always-ask' | 'write' | 'yolo'
export type PermissionTier = 'cautious' | 'standard' | 'open'

export interface PermissionValues {
  /** 新对话默认沙箱（Codex） */
  sandbox: SandboxLevel
  /** TAVO harness 调工具前问不问你 */
  ompApproval: OmpApproval
  /** 读取并显示 Claude Code 额度（读钥匙串里的 OAuth 令牌，同意闸在 quotaApi.fetchUsage 第一行） */
  quota: boolean
}

export const PERMISSION_TIERS: Readonly<Record<PermissionTier, Readonly<PermissionValues>>> = {
  cautious: { sandbox: 'read-only', ompApproval: 'always-ask', quota: false },
  standard: { sandbox: 'workspace-write', ompApproval: 'write', quota: true },
  open: { sandbox: 'danger-full-access', ompApproval: 'yolo', quota: true }
}

/** 界面上从左到右的顺序 */
export const TIER_ORDER: readonly PermissionTier[] = ['cautious', 'standard', 'open']

/** 档位页逐项列出的顺序（也是 diffValues 的输出顺序） */
export const PERMISSION_KEYS: readonly (keyof PermissionValues)[] = ['sandbox', 'ompApproval', 'quota']

const SANDBOX_LEVELS: readonly SandboxLevel[] = ['read-only', 'workspace-write', 'danger-full-access']
const OMP_APPROVALS: readonly OmpApproval[] = ['always-ask', 'write', 'yolo']

export function isSandboxLevel(v: unknown): v is SandboxLevel {
  return typeof v === 'string' && (SANDBOX_LEVELS as readonly string[]).includes(v)
}

export function isOmpApproval(v: unknown): v is OmpApproval {
  return typeof v === 'string' && (OMP_APPROVALS as readonly string[]).includes(v)
}

/** 两组取值哪几项不一样（档位页的「会改 N 项」与逐行差异都用它）。 */
export function diffValues(a: PermissionValues, b: PermissionValues): (keyof PermissionValues)[] {
  return PERMISSION_KEYS.filter((k) => a[k] !== b[k])
}

/** 从取值反推档位；和哪档都不一样 → null，也就是「自定义档」。 */
export function tierOf(v: PermissionValues): PermissionTier | null {
  return TIER_ORDER.find((t) => diffValues(PERMISSION_TIERS[t], v).length === 0) ?? null
}

export function chatPermissionOf(s: SandboxLevel): ChatPermission {
  return s === 'danger-full-access' ? 'full' : 'guarded'
}

/** 这次应用会**新放开**哪几项：沙箱从别的档变成完全放开、omp 审批从别的档变成直接执行。
 *  非空就要先过一道危险确认（和以前设置里点「完全放开」同一道）；已经是放开的不再问，额度读取不算放开。 */
export function loosenedKeys(applied: PermissionValues, draft: PermissionValues): ('sandbox' | 'ompApproval')[] {
  const out: ('sandbox' | 'ompApproval')[] = []
  if (draft.sandbox === 'danger-full-access' && applied.sandbox !== 'danger-full-access') out.push('sandbox')
  if (draft.ompApproval === 'yolo' && applied.ompApproval !== 'yolo') out.push('ompApproval')
  return out
}

/** 当前真正生效的默认沙箱：显式存过 defaultSandbox 就用它，否则按 chatPermission 派生（加这个字段之前的行为原样）。 */
export function effectiveSandbox(p: { defaultSandbox?: unknown; chatPermission?: unknown }): SandboxLevel {
  return isSandboxLevel(p.defaultSandbox) ? p.defaultSandbox : codexSandboxFor(p.chatPermission)
}

/**
 * 渲染层传来的整组取值。认不出的字段按**标准档**的取值兜底，额度只认真布尔。
 * 关键性质：**无论传来什么垃圾，都不会落到「完全放开 / 直接执行」** —— 放开只能由用户明确选出来。
 */
export function sanitizePermissionValues(v: unknown): PermissionValues {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  const std = PERMISSION_TIERS.standard
  return {
    sandbox: isSandboxLevel(o.sandbox) ? o.sandbox : std.sandbox,
    ompApproval: isOmpApproval(o.ompApproval) ? o.ompApproval : std.ompApproval,
    quota: o.quota === true
  }
}
