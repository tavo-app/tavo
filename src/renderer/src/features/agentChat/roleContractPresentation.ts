import type { RoleAccessSummary, RoleActionView } from '../../../../shared/roleAccessSummary.ts'

// Presentation only. A launch configuration is not a native filesystem attestation.
// Never derive a scope from a role name, contract prose, approval policy or host write guard.
export function contractScope(facts?: RoleAccessSummary) {
  if (!facts) return 'waiting'
  if (facts.cli === 'codex') {
    const native = facts.nativeSandboxConfirmed === true
    switch (facts.localSandbox) {
      case 'read-only': return native ? 'readOnly' : 'readOnlyFlag'
      case 'workspace-write': return native ? 'workspace' : 'workspaceFlag'
      case 'danger-full-access': return native ? 'full' : 'fullFlag'
    }
  }
  return facts.writeTools === 'restricted' ? 'restrictedOnly' : 'unverified'
}

export type RoleAction = 'report' | 'merge' | 'review'
export function primaryRoleAction(v: RoleActionView, busy: boolean): RoleAction | null {
  if (v.review && v.review.state !== 'passed') return 'review'
  if (!busy && v.canMerge) return 'merge'
  if (!busy && typeof v.reportSequence === 'number') return 'report'
  return v.review ? 'review' : null
}
