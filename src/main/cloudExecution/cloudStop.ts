import type { CloudCancelOutcome } from '../../shared/cloudExecution.ts'

/** Local CLI closure is not a remote termination witness. Never settle a newer round. */
export async function settleCloudStop(confirmation: Promise<CloudCancelOutcome>, current: () => boolean,
  finish: (key: 'cloud.stop.confirmed' | 'cloud.stop.unconfirmed') => void, release: () => void): Promise<void> {
  let outcome: CloudCancelOutcome
  try { outcome = await confirmation } catch { outcome = 'unconfirmed' }
  try { if (current()) finish(outcome === 'confirmed' ? 'cloud.stop.confirmed' : 'cloud.stop.unconfirmed') }
  finally { release() }
}
