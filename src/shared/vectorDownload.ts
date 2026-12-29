export type VectorPullCode = 'unavailable' | 'busy' | 'cancelled' | 'http' | 'timeout' | 'network' | 'size' | 'checksum' | 'disk'
export type VectorPullResult = { ok: true } | { ok: false; code: VectorPullCode }
export type VectorPackStatus = { available: boolean; installed: boolean; downloading: boolean; received: number; total: number; locationProblem?: true }
