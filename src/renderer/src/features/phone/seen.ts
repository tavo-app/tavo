import { statusOf, type RawSignals } from '../status/machine.ts'

export function clearsOnSeen(sid: string, raw: RawSignals): boolean {
  return !!sid && statusOf(sid, raw) === 'done'
}
