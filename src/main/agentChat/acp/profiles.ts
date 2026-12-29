// 哪家 ACP agent 用哪两份声明（ACP 通用化 P0「拆」任务 8；P2a 任务 12 接上通用启动器；P2b 任务 2 接上开关来源与白名单）。
//
// **这是全仓唯一按 agent id 对应声明的地方**：transport、`makeAcpLive`、`acpSystemPrompt` 都只经这里拿到的声明办事，不按 id 分支。
// 拿不到声明的 ACP adapter，`agentChat/session.ts` 的 `startManagedPane` 紧跟 `getAdapter` 之后就拒（`errCore.chat.acpUnsupported`），
// 不会退回 omp 的老路，也不会先写了守卫 / 章程再拒。
// 内置的只有 omp 一家（不走声明表）；别的 ACP adapter 要在 `decls`（数据声明表）里、且过 `acp/declUsable.ts` 的 `acpDeclUsable`（写得对、是名单里那个程序），
// 才按 `acp/genericProfile.ts` 生成声明（按声明对象缓存，同一份声明的所有会话共用一份冻住的结果）。
// `decls` 缺省 = `acp/agentsFlag.ts` 的 `releasedAcpDecls()`：开关 `experimentalAcpAgents` 关（默认）→ 空表；开 → 声明表里已放出的
// （P2d 起有 OpenCode 一家，其余 11 家未验证）。产品代码只许单参数调用，显式传 `decls` 的口子只给测试（`acp/agentsFlag.test.ts` 钉着）。
// electron-free，顺着运行时 import 走到底也碰不到 prefs.ts 与 electron（`acp/electronFree.test.ts` 钉着）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { CliAdapter } from '../../../shared/agentChat.ts'
import type { AcpAgentDecl } from '../../../shared/acpAgentDecl.ts'
import { ompAcpLaunch } from '../omp/acpLaunch.ts'
import { ompAcpProtocol } from '../omp/acpProtocol.ts'
import { applicationHome } from '../../appHome.ts'
import { PROBE_ENV } from '../../probeEnv.ts'
import { releasedAcpDecls } from './agentsFlag.ts'
import { acpBaseEnv } from './baseEnv.ts'
import { acpDeclUsable } from './declUsable.ts'
import { createGenericAcpProfiles, type GenericLaunchDeps } from './genericProfile.ts'
import { readMcpServers } from './mcpServers.ts'
import type { AcpProfiles } from './profile.ts'
import { currentGlobalRules, writeGlobalRules } from '../../rulesSync/globalRules.ts'
import { autoOnlyRuleFile, autoReadBlocked, findGitRoot, projectRuleFiles, readRuleFile, refusedProjectPath, ruleFileCheck } from './projectRules.ts'
import { spawnAcpProcess } from './spawn.ts'
import { whichSafe } from './which.ts'

/** 通用启动器的真依赖。PATH 每次现读（`PROBE_ENV.PATH` 启动后会被登录 shell 问到的真实 PATH 换掉）；`acpBaseEnv` / `whichSafe` 不读 `process.env` */
const realDeps: GenericLaunchDeps = {
  which: (bin, cwd) => whichSafe(bin, PROBE_ENV.PATH ?? '', cwd),
  isDir: (dir) => fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() === true,
  projectRules: (cwd) => projectRuleFiles(cwd, os.homedir(), ruleFileCheck([os.homedir(), applicationHome()], process.platform), autoOnlyRuleFile),
  globalRules: { text: currentGlobalRules, file: (host) => writeGlobalRules(path.join(host.userData, 'rules-sync', 'global-rules.md'), currentGlobalRules()) },
  readRuleFile: (p) => readRuleFile(p),
  autoReadBlocked: (cwd, names) => autoReadBlocked(cwd, os.homedir(), names, ruleFileCheck([os.homedir(), applicationHome()], process.platform)),
  refusedProjectPath: (cwd, entries) => refusedProjectPath(cwd, os.homedir(), entries, findGitRoot),
  baseEnv: (passthrough) => acpBaseEnv(PROBE_ENV, passthrough),
  dataDir: (host, id) => path.join(host.userData, 'acp-agents', id),
  mkdirp: (dir) => {
    fs.mkdirSync(dir, { recursive: true })
  },
  dirFs: {
    kind: (file) => {
      const st = fs.lstatSync(file, { throwIfNoEntry: false })
      return !st ? 'none' : st.isSymbolicLink() ? 'symlink' : st.isFile() ? 'file' : 'other'
    },
    realpath: (p) => fs.realpathSync(p)
  },
  managedFs: {
    readFile: (file) => {
      try {
        return fs.readFileSync(file, 'utf8')
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw e
      }
    },
    writeFile: (file, text, mode) => fs.writeFileSync(file, text, { mode, flag: 'wx' }),
    kind: (file) => {
      const st = fs.lstatSync(file, { throwIfNoEntry: false })
      return !st ? 'none' : st.isSymbolicLink() ? 'symlink' : st.isFile() ? 'file' : 'other'
    },
    realpath: (p) => fs.realpathSync(p),
    rename: (from, to) => fs.renameSync(from, to),
    mkdir: (dir) => {
      fs.mkdirSync(dir, { recursive: true })
    },
    remove: (file) => fs.rmSync(file, { force: true }),
    // owned 整份覆盖了别人的内容时记一行（调用方只给路径，不给内容）
    log: (m) => console.warn(m)
  },
  readMcpServers,
  spawn: spawnAcpProcess
}

const generated = new WeakMap<AcpAgentDecl, AcpProfiles>()

export function acpProfilesFor(adapter: Pick<CliAdapter, 'id' | 'transport'>, decls: readonly AcpAgentDecl[] = releasedAcpDecls()): AcpProfiles | undefined {
  if (adapter.transport !== 'acp') return undefined
  if (adapter.id === 'omp') return { protocol: ompAcpProtocol, launch: ompAcpLaunch }
  const decl = decls.find((d) => typeof d === 'object' && d !== null && d.id === adapter.id)
  if (!decl) return undefined
  // 写得对不对、是不是名单里那个程序，和 agent 清单同一个判据（`acp/declUsable.ts`）。放在缓存之前：
  // 同一个声明对象事后被改了 bin，也不会拿到先前生成的结果
  if (!acpDeclUsable(decl)) return undefined
  const cached = generated.get(decl)
  if (cached) return cached
  const profiles = createGenericAcpProfiles(decl, realDeps)
  generated.set(decl, profiles)
  return profiles
}
