// Main-issued, content-free witness independent of the transcript. Immutable O(1) indexes:
// history key catches missing/replaced JSON; native ID catches old clients that omit the restore bit.
// Both point to the digest of the same closed snapshot (includes CLI/account/canonical cwd).
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import type { RoleSessionSnapshot } from '../../shared/roleSessionSnapshot.ts'

const digest = (s: string) => createHash('sha256').update(s).digest('hex')
export function createRoleHistoryProof(dir: () => string) {
  const index = (kind: 'history'|'resume', id: string) => path.join(dir(), '.role-receipts', kind+'-'+digest(id))
  // null = definitely absent, false = present but unusable, never a legacy record.
  function read(file: string): string|null|false {
    try {
      const value = fs.readFileSync(file,'utf8')
      return /^[0-9a-f]{64}$/.test(value) && value.length === 64 ? value : false
    } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : false }
  }
  function ensure(file: string, value: string, known: string|null|false): boolean {
    if (known !== null) return known === value
    try {
      fs.mkdirSync(path.dirname(file), {recursive:true,mode:0o700})
      // Never replace an existing binding; a crash leaving a short write is a barrier, not absence.
      fs.writeFileSync(file,value,{flag:'wx',mode:0o600,flush:true})
      return true
    } catch (e) { return (e as NodeJS.ErrnoException).code === 'EEXIST' && read(file) === value }
  }
  return {
    byKey: (key: string) => read(index('history',key)) !== null,
    byResume: (id: string) => read(index('resume',id)) !== null,
    bind(snapshot: RoleSessionSnapshot): boolean {
      const value = digest(JSON.stringify(snapshot))
      const byId = index('resume',snapshot.resumeId), byKey = index('history',snapshot.historyKey)
      const idValue = read(byId), keyValue = read(byKey)
      if ((idValue !== null && idValue !== value) || (keyValue !== null && keyValue !== value)) return false
      return ensure(byId,value,idValue) && ensure(byKey,value,keyValue)
    }
  }
}
