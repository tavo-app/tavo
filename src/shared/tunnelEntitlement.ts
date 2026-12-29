
export const ENT_DENY_CODES = ['plan-required', 'plan-expired', 'quota-exceeded'] as const
export type EntDenyCode = (typeof ENT_DENY_CODES)[number]

export const isEntDenyCode = (x: unknown): x is EntDenyCode => typeof x === 'string' && (ENT_DENY_CODES as readonly string[]).includes(x)
