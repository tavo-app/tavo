export const SENT_ECHO_MS = 3000

/** 是写回来的 → 去掉已发的那句、剩下的（多半是空串）；不是 → null */
export function sentEchoRest(next: string, sent: string): string | null {
  const s = sent.trim(), n = next.trimStart()
  if ([...s].length < 2 || !n.startsWith(s)) return null
  return n.slice(s.length).replace(/^[\s。．.，,！!？?]+/, '')
}
