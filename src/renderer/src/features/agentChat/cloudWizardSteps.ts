// Pure step logic for the add / edit machine wizard (machine library, 2026-12-16). Kept apart from rendering so it can be unit-tested.
// The UI keeps a history stack of visited steps; Back pops it.
// No project step: a machine belongs to no project. A project's folder on the machine is created lazily on its first run.
// This is the 「高级」 path since 2026-12-21 (SSH alias, run the script yourself); the default one is CloudMachineSetup.tsx (just an IP).
// Adding: name & alias → account / runner / work root → install script (the user runs it) → save (explicit consent) → check.
// Editing goes through the install script too, but it can be skipped there: a migrated machine (no work root
// authorized, old runner) has to rerun it before a new project's folder can be created (终审 I3).
export type CloudWizardStep = 'name' | 'server' | 'script' | 'save' | 'check'

const ADD_NEXT: Partial<Record<CloudWizardStep, CloudWizardStep>> = { name: 'server', server: 'script', script: 'save', save: 'check' }
const EDIT_NEXT: Partial<Record<CloudWizardStep, CloudWizardStep>> = ADD_NEXT

/** Linear next step; `check` is the end. */
export function resolveNextStep(step: CloudWizardStep, opts: { editing?: boolean } = {}): CloudWizardStep {
  const next = (opts.editing ? EDIT_NEXT : ADD_NEXT)[step]
  if (!next) throw new Error(`no step after ${step}`)
  return next
}

// Same defaults the app-run install uses (main/cloudExecution/machineSetup.ts).
import { DEFAULT_ACCOUNT, defaultRunnerPath, defaultWorkRoot } from '../../../../shared/cloudMachineSetup.ts'
export { DEFAULT_ACCOUNT, defaultRunnerPath, defaultWorkRoot }
/** Editing: the account isn't saved, so read it back out of /home/<account>/… (/Users/<account>/… on a Mac); anything else → the default. */
export function accountFromRunnerPath(runnerPath: string | undefined): string {
  return /^\/(?:home|Users)\/([a-z_][a-z0-9_-]*)\//.exec(runnerPath ?? '')?.[1] ?? DEFAULT_ACCOUNT
}

/** Save-step consent (phase 2, Task 6 review). A NEW machine keeps phase 1's rule: the box must be ticked and it saves
 *  isolatedCommands:true. An EDIT saves exactly the box state (pre-filled from the machine), so a machine that only allows
 *  remote AI subtasks can rerun the install script without being switched to running commands. aiSubtasks is never touched here. */
export function wizardCanSave(editing: boolean, checked: boolean): boolean { return editing || checked }
export function wizardConsentPatch(editing: boolean, checked: boolean): { isolatedCommands: boolean } { return { isolatedCommands: editing ? checked : true } }
