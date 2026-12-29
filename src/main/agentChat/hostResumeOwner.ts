// resumeOwner.ts（纯查盘）接上本机的路径：项目改过名的旧目录、后加账号的配置目录。2026-12-21 从 session.ts 搬出，内容没改。
import fs from 'node:fs'
import path from 'node:path'
import { accountsStore } from '../accounts/service.ts'
import { hostPaths } from './omp/host.ts'
import { codexSandboxOf, resumeOwnerOf, type OwnerLookupPaths, type ResumeOwner } from './resumeOwner.ts'

/** 查 resumeId 的签发者。 */
export const ownerOfResume = (resumeId: string, cwd: string): ResumeOwner | null => resumeOwnerOf(resumeId, cwd, lookupPaths(cwd))
/** 这个 Codex 会话最近用的沙箱；查不到 null */
export const codexSandboxOfResume = (resumeId: string, cwd: string): string | null => codexSandboxOf(resumeId, lookupPaths(cwd))

/** pastPaths 从 projects.json 读（项目改过名时 Claude 的目录名跟着变）。 */
function lookupPaths(cwd: string): OwnerLookupPaths {
  const host = hostPaths()
  let pastPaths: string[] = []
  try {
    const raw = fs.readFileSync(path.join(host.userData, 'projects.json'), 'utf8')
    const list = JSON.parse(raw) as { path?: string; pastPaths?: string[] }[]
    pastPaths = (Array.isArray(list) ? list.find((x) => x?.path === cwd)?.pastPaths : undefined) ?? []
  } catch {
    /* 读不到就只查当前路径 */
  }
  // 后加账号的会话文件在它自己的配置目录里（不在默认的 ~/.claude、~/.codex）；configDirs 只给路径、不读凭据
  let extraConfigDirs: string[] = []
  try {
    const dirs = accountsStore().configDirs()
    extraConfigDirs = [...Object.values(dirs.default), ...Object.values(dirs.accounts)]
  } catch {
    /* 登记表读不到就只查默认目录（与以前相同） */
  }
  return { home: host.home, userData: host.userData, pastPaths, extraConfigDirs }
}
