/** 常见档位（2026-10-20）：名字按界面语言走词典 chat.effort.level.*。CLI 给的 label 不可靠 —— Claude / Codex 适配器写死中文，
 *  Codex 动态清单给的是英文长描述，英文界面会露出「最高」、中文界面会露出英文句子。认不出的 id 才用 CLI 自己给的名字。 */
export const KNOWN_EFFORTS = ['off', 'auto', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const
export type KnownEffort = typeof KNOWN_EFFORTS[number]
const KNOWN = new Set<string>(KNOWN_EFFORTS)
export function knownEffort(id: string): KnownEffort | null {
 const k = id.trim().toLowerCase()
 if (k === 'none') return 'off' // Codex 的 none 与 omp 的 off 是同一件事：不思考
 return KNOWN.has(k) ? (k as KnownEffort) : null
}

/** Percent is presentation-only; the transport receives a real catalog id. */
export function effortIndex(percent:number,count:number):number {
 return Number.isFinite(percent) ? Math.round(Math.max(0,Math.min(100,percent))*Math.max(0,count)/100) : 0
}
