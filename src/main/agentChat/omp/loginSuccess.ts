import { invalidateOmpModels } from './modelProbe.ts'
import { readOmpSetup, writeOmpSetup } from './store.ts'

export interface OmpLoginSuccessDeps {
  read: typeof readOmpSetup
  write: typeof writeOmpSetup
  invalidate: () => void
  now: () => number
}

export function completeOmpLogin(userData: string, provider: string, deps: OmpLoginSuccessDeps): void {
  deps.invalidate()
  const prev = deps.read(userData)
  if (prev.provider?.id !== provider) return
  deps.write(userData, { ...prev, provider: { ...prev.provider, loggedInAt: deps.now() } })
}

export const defaultOmpLoginSuccessDeps: OmpLoginSuccessDeps = {
  read: readOmpSetup,
  write: writeOmpSetup,
  invalidate: invalidateOmpModels,
  now: Date.now
}
