import { CloudError, exportableFile } from '../../shared/cloudExecution.ts'
import { collectCloudSnapshot } from './snapshot.ts'

/** Internal, trusted project profile (never tool/renderer arguments). Only the manual
 * test path may consume it. v1 command submission is intentionally unchanged. */
export interface CloudTestProfile {
  id: string
  version: number
  files: readonly string[]
  entry: string
  lockFile: string
  nodeVersion: string
}
export interface CloudTestEnvironment {
  nodeVersion: string
  lockSha256: string
  dependencies: 'builtin-only'
}

export async function createCloudTestSnapshot(project: string, approvedUntracked: readonly string[], profile: CloudTestProfile, env: CloudTestEnvironment) {
  if (typeof profile?.id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(profile.id) || !Number.isSafeInteger(profile.version) || profile.version < 1 ||
      !Array.isArray(profile.files) || !profile.files.length || profile.files.length > 128 ||
      new Set(profile.files).size !== profile.files.length || !profile.files.every(name => exportableFile(name) && /^[A-Za-z0-9_][A-Za-z0-9_./-]*$/.test(name)) ||
      !profile.files.includes(profile.entry) || !profile.files.includes(profile.lockFile) || profile.entry === profile.lockFile ||
      !/\.(?:mjs|cjs|js|ts)$/.test(profile.entry)) throw new CloudError('configuration')
  if (!env || env.dependencies !== 'builtin-only' || !/^v\d+\.\d+\.\d+$/.test(profile.nodeVersion) ||
      env.nodeVersion !== profile.nodeVersion || !/^[a-f0-9]{64}$/.test(env.lockSha256)) throw new CloudError('not-ready')
  const snapshot = await collectCloudSnapshot(project, approvedUntracked, profile.files)
  if (snapshot.files.find(f => f.path === profile.lockFile)?.sha256 !== env.lockSha256) throw new CloudError('not-ready')
  return { presetId: profile.id, presetVersion: profile.version, entry: profile.entry, snapshot, lockSha256: env.lockSha256, nodeVersion: env.nodeVersion }
}
