import { capabilityGuidanceDir } from '../../capabilityBundlePaths.ts'
// 起一个 omp 进程之前要准备的全部东西：**受管配置落盘** ＋ **spawn 参数组装**。
//
// ── 为什么这两件事在同一个文件里 ────────────────────────────────────────────
// 它们是同一个不变量的两半：「omp 跑起来时，看到的必须是我们说了算的那套配置」。
// 拆开的话，很容易出现「env 指向 A 目录、配置写进 B 目录」这种谁看都对、合起来全错的状态
// —— 而那正是 §2.4 隔离承诺里最难发现的破法（`docs/superpowers/specs/2026-09-01-omp-底座接入-design.md`）。
//
// ── 这个文件**零 electron、零 mcpBridge**，别加回去 ──────────────────────────
// 原来它 import 了两样东西：`app`（只为 `hostPaths()` 那 5 行）和 mcpBridge 的
// `mcpEnv` / `agentMcpConfigPath`。代价是两条：
//   ① 循环依赖 `launch → mcpBridge → quotaStore → launch`（2026-09-03 代码地图查出来的）；
//   ② mcpBridge 那条链上有无扩展名的相对 import（`./plugins`），Node 的 ESM 解析器认不了，
//      于是整个模块在 `node --test` 下**加载不了** —— `readMcpServers` 里那段
//      角色禁用逻辑一条测试都没有，而它静默失效的表现是「某个角色够到了不该够到的 MCP server」。
// 现在两样都由**调用方注入**：`hostPaths()` 搬去了 `./host.ts`，
// `mcpEnv` 与 MCP 配置路径由 `session.ts` 算好传进来。
// `launch.test.ts` 第一条测试就钉着这件事 —— 加回任何一个 import，它当场红。
//
// ── 三道闸：不满足就不起进程 ────────────────────────────────────────────────
// omp 的 `resolveConfigValue`（上游 `config/resolve-config-value.ts:21-27`）是
// 「环境变量取不到就**把那串字面量当 key 用**」。所以少注入一把 key 的症状不是
// 「未配置」而是 **provider 回 401**，用户会跑去改一把**根本没被读到**的 key。
// 与其让他去追那个幻觉，不如在起进程之前就说清楚缺什么。
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import type { HostPaths } from '../../../shared/agentChat'
import type { AcpProcess } from '../acp/transport.ts'
import { spawnAcpProcess, type AcpSpawnSpec } from '../acp/spawn.ts'
import type { RoleBinding } from '../../../shared/roleBinding.ts'
import { ompLaunchGate } from '../../../shared/ompSetup.ts'
import { tm } from '../../../shared/i18n/current.ts'
import { ompAcpArgs, ompAgentDir, ompBaseEnv, ompBinPathOrNull, ompHostExtensionPath } from './paths.ts'
import { SELF_RUN_EXT_FILE, SELF_RUN_EXTENSION_SOURCE } from './selfRunSignal.ts'
import { readOmpSetup } from './store.ts'
import {
  ompConfigYml,
  ompEasTermSkillDir,
  ompModelsYml,
  ompSkillMarkdown,
  ompSkillsDir,
  OMP_MODELS_FILENAME
} from './config.ts'


/** 起 omp 要的一切。形状就是通用的 `AcpSpawnSpec`（`acp/spawn.ts`），这里只留个 omp 侧的名字。 */
export type OmpSpawnSpec = AcpSpawnSpec

/** 起不来的原因。**分类是给界面用的**，不是给日志用的：
 *  每一类对应用户要做的一件**不同**的事，所以不能合并成一句「配置有问题」。 */
export type OmpBlockedReason =
  /** 包里没有这个平台的二进制（或被改名了） */
  | 'no-binary'
  /** 还没选 provider —— `prefs.omp` 是空的 */
  | 'no-provider'
  /** 选了 provider，但那把 key 不在密钥柜里 */
  | 'no-key'
  /** key 在柜里，但柜子锁着 */
  | 'vault-locked'

export type OmpLaunchPlan =
  | { ok: true; spec: OmpSpawnSpec }
  | { ok: false; reason: OmpBlockedReason; message: string }

export interface OmpLaunchInput {
  onLaunchArgs?:(args:readonly string[])=>void
  cwd: string
  host: HostPaths
  /** 选了哪家。**闸门现在只剩这一条判据** —— 凭证在不在、过没过期全是 omp
   *  自己的事（在它的 `agent.db` 里），它比我们清楚，报的话也比我们编的准。
   *  我们唯一还该拦的是「压根没选服务商」，因为那时连起哪一家都不知道。 */
  provider?: string
  /** MCP 桥的凭证（`mcpBridge.mcpEnv()` 的产物）。**由调用方算好传进来。**
   *
   *  **不传就一个都不注入** —— 冒烟那条路径按设计不碰任何工具，
   *  多给一个能调本机 MCP 桥（含 `/secret-env` 路由）的 token 是白送一条出口。
   *  从「传 false」改成「不传」是有意的：默认值现在站在安全那一边，
   *  忘了传的后果是少一个能力，而不是多一条出口。 */
  mcpEnv?: Record<string, string>
  finalizeEnv?: (env: Record<string, string>) => NodeJS.ProcessEnv
  onStopped?: () => void
  /** 覆盖默认的 `omp acp` 参数。冒烟用它把工具集钉更窄 */
  extraArgs?: string[]
  /** 角色契约原文（`AgentRole.contract`）。走 `--append-system-prompt`。
   *  **只在 spawn 时传一次** —— 会话跑起来之后换角色改不了，
   *  界面那侧因此规定「换角色 = 结束当前会话重开」。 */
  roleContract?: string
  /** 角色边界在 omp 上的落法（`bindRole(bounds, 'omp').omp`，由 session.ts 算好传进来）。
   *  这里只收 `removeTools`（从 `--tools` 白名单里减）——`dropServers` / `dropServerPatterns`
   *  两项是 `readMcpServers` 的参数，不经这个结构，`Pick` 钉住这一点：
   *  加宽这个类型不该是「顺手把整个 `omp` 形状搬过来」。 */
  roleOmp?: Pick<RoleBinding['omp'], 'removeTools'>
  /** 从 `--tools` 里再减掉的名字：自愈重试带下来的 + 这个版本已经落盘的拒绝集。
   *  与角色 deny 同一方向（减法），拼在它后面一起交给 `ompAcpArgs`。 */
  toolRejects?: readonly string[]
  /** 这段对话单独的审批档位（`--approval-mode`）；不给就读全局设置 */
  approvalMode?: 'always-ask' | 'write' | 'yolo'
  /** 云执行开着这一场：`bash` 从 `--tools` 白名单里摘掉（第一道锁，`writeManagedConfig` 的
   *  `tools.approval.bash:'deny'` 是第二道，两处各自独立判断，别指望这里顺带带上配置文件）。 */
  cloudPreferred?: boolean
  /** 带上「它自己起的那一段报给宿主」的引擎扩展（`omp/selfRunSignal.ts`）。**只有对话那条路给**（`omp/acpLaunch.ts`）：
   *  读它的是 `acp/transport.ts`，别的入口（冒烟、助理简报、Bot 文本）没人读，带了只是往 stderr 多写几行。
   *  `openOmpProcess` 据此当场写文件、把路径放进 `extension`；写不了就不带 */
  selfRunSignal?: boolean
  /** 要带进去的引擎扩展文件（绝对路径），进 `--extension=`。一般不直接给：由 `openOmpProcess` 按 `selfRunSignal` 填 */
  extension?: string
}

/** 组装 spawn 需要的一切，并在起进程**之前**把不该起的挡下来。
 *
 *  返回值刻意是判别联合而不是抛异常：调用方要把 `reason` 翻成
 *  `{k:'error', kind:'setup'}` 推给界面，异常携带不了这个分类。 */
export function planOmpLaunch(input: OmpLaunchInput): OmpLaunchPlan {
  const bin = ompBinPathOrNull(input.host)
  if (!bin || !fs.existsSync(bin)) {
    return {
      ok: false,
      reason: 'no-binary',
      // 没有失败卡的 fatal（transport 原样推 message），会进电脑红条与手机 status.notice：走词典（裁定 R14）
      message: tm('errCore.omp.noBinary')
    }
  }

  // **闸门只剩一条判据了**（`shared/ompSetup.ts` 的 `ompLaunchGate`，纯函数、有单测）。
  // 拆掉密钥柜之后这里不再问柜子要任何东西 —— 凭证是 omp 自己的事。
  const gate = ompLaunchGate({ provider: input.provider })
  if (!gate.ok) return { ok: false, reason: gate.reason, message: gate.message }

  // **一个 key 都不注入。** omp 的 `auth-broker` 自己存、自己续期，
  // 需要 API key 的那些 provider 它自己会问。我们再塞一份进去只会打架：
  // `models.yml` 里的 `apiKey` 会**压过** broker 的凭证，登录成功也 401
  // （2026-09-02 真机，用户看到的是 MiniMax 的 1004）。
  const env: Record<string, string> = {
    ...ompBaseEnv(input.host),
    ...(input.mcpEnv ?? {})
  }

  return {
    ok: true,
    spec: {
      bin,
      cwd: input.cwd,
      env,
      args:
        input.extraArgs ??
        ompAcpArgs(input.host, input.roleContract, [...(input.roleOmp?.removeTools ?? []), ...(input.toolRejects ?? []), ...(input.cloudPreferred ? ['bash'] : [])], input.approvalMode, input.extension)
    }
  }
}

/** 把受管配置整份写到 `<agentDir>`。**每次 spawn 之前都写一遍。**
 *
 *  为什么是「整份重写」而不是「有就不动」：这是我们的目录、我们说了算
 *  （与 `agentRules.ts` 分发规则同一条纪律）。用户要改走我们的设置面板，
 *  手改这里下次起会话就被覆盖 —— 生成的文件头里写明了这一点。
 *
 *  代价（`config.ts` 文件头也记了）：omp 自己 `settings.set` 写回文件的状态会被一并覆盖。
 *  哪天要给它留自留地，就改成「读回来 + 只覆盖我们那几个键」，`ompConfigYml` 的返回值
 *  仍然是那份权威清单。
 *
 *  失败一律抛 —— 配置写不进去还硬起进程，等于分发一个**四条 deny 全没生效**的
 *  agent（生图 / 浏览器 / 电脑控制 / TTS 一路放行），那是红线。
 *  审批档位倒是可以缺省（缺省即 yolo，那本来就是默认），deny 不行。
 *
 *  **每次 spawn 前都读一遍用户的档位**，所以设置面板改完不用重启 ——
 *  下一次起会话自然带上。（判据挂在「起会话」这个必经之路上，
 *  不挂在某次点击的回调里 —— 那个形状在 omp 这条链路上已经错过三次。） */
export function writeManagedConfig(host: HostPaths, options: { guidanceEnabled?: boolean; cloudPreferred?: boolean } = {}): void {
  const agentDir = ompAgentDir(host.userData)
  fs.mkdirSync(agentDir, { recursive: true })
  const approvalMode = readOmpSetup(host.userData).approvalMode
  fs.writeFileSync(
    path.join(agentDir, 'config.yml'),
    ompConfigYml(agentDir, { approvalMode, cloudPreferred: options.cloudPreferred }),
    'utf8'
  )
  fs.writeFileSync(path.join(agentDir, OMP_MODELS_FILENAME), ompModelsYml(), 'utf8')
  // 残留的 config.yaml 读不到（上游命中第一个就 return，`config.yml` 排第一），
  // 删它纯粹是别让排障的人对着一个永不生效的文件想半天。
  const stale = path.join(agentDir, 'config.yaml')
  if (fs.existsSync(stale)) fs.rmSync(stale, { force: true })
  if (options.guidanceEnabled !== false) copySkill(host, agentDir)
  else fs.rmSync(ompEasTermSkillDir(agentDir), { recursive: true, force: true })
}

function copySkill(host: HostPaths, agentDir: string): void {
  try {
    const src = capabilityGuidanceDir(host)
    if (!fs.existsSync(src)) return
    const dst = ompEasTermSkillDir(agentDir)
    fs.mkdirSync(ompSkillsDir(agentDir), { recursive: true })
    fs.rmSync(dst, { recursive: true, force: true })
    fs.cpSync(src, dst, { recursive: true })
    const md = path.join(dst, 'SKILL.md')
    if (fs.existsSync(md)) fs.writeFileSync(md, ompSkillMarkdown(fs.readFileSync(md, 'utf8')), 'utf8')
  } catch (e) {
    console.error('[omp] 拷 eas-term skill 失败（不致命，模型会少一份规则）：', e)
  }
}

/** 把「它自己起的那一段报给宿主」的引擎扩展写到 `<userData>/omp/host-ext/`，回它的路径；写不了回 undefined
 *  （这一次就不带它：旁路不通，那一段界面上看不到，发消息照常由 `busyHold` 等它空下来 —— 不为这个拦住起对话）。
 *
 *  内容没变就不动；要写就先写临时文件再改名。别的对话的引擎可能正在加载同一个文件，就地覆盖会让它读到半个文件。 */
export function writeSelfRunExtension(host: HostPaths): string | undefined {
  try {
    const file = ompHostExtensionPath(host.userData, SELF_RUN_EXT_FILE)
    let current: string | undefined
    try {
      current = fs.readFileSync(file, 'utf8')
    } catch {
      /* 还没写过 */
    }
    if (current !== SELF_RUN_EXTENSION_SOURCE) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const tmp = `${file}.${process.pid}.tmp`
      fs.writeFileSync(tmp, SELF_RUN_EXTENSION_SOURCE, 'utf8')
      fs.renameSync(tmp, file)
    }
    return file
  } catch (e) {
    console.error('[omp] 写引擎扩展失败（不致命：它自己接着干的那一段界面上看不到，发消息照常等它）：', e)
    return undefined
  }
}

/** 起 omp：`planOmpLaunch`（闸门 + 参数）+ `spawnAcpProcess`（真正起进程、包成 `AcpProcess`，
 *  切行 / stderr / 退出 / kill 的写法与理由都在 `acp/spawn.ts`）。
 *  这一层只多管一件事：闸门没过时的 `setup` 分类。 */
export function openOmpProcess(
  input: OmpLaunchInput
): { ok: true; proc: AcpProcess } | { ok: false; message: string; setup: boolean } {
  // 引擎扩展和带它的那个参数在同一处落：带了 `--extension=` 的这一次，文件就是这一次核对过的那一份
  const plan = planOmpLaunch(input.selfRunSignal && !input.extension ? { ...input, extension: writeSelfRunExtension(input.host) } : input)
  if (!plan.ok) {
    // 'no-binary' 是「这个包坏了」，另外三类都是「你还没配好」——
    // 界面据此决定摆的是普通错误还是「去设置」入口。
    return { ok: false, message: plan.message, setup: plan.reason !== 'no-binary' }
  }
  return spawnAcpProcess(plan.spec, {
    onLaunchArgs: input.onLaunchArgs,
    finalizeEnv: input.finalizeEnv,
    onStopped: input.onStopped,
    // 关会话 / 退出应用连子孙进程一起收（2026-12-17，引擎 19）：`cmd &` 放到后台的命令是引擎的子进程、自成进程组，
    // 只杀引擎本体它们会留下来，还拖着引擎的共享守护进程不退（19.7.1 实测）。18.17.0 收到 SIGTERM 会自己停掉后台任务；
    // 19 在 ACP 下把这件事交给宿主（上游只在 `backgroundLifecycle === "interactive"` 时自己收）。Windows 上不做（见 `acp/spawn.ts`）
    reapDescendants: true
  })
}

/** 问 omp 要订阅额度。**独立的短命进程**，与 Codex 读自己的日志是同一个模式。
 *
 *  事件流里只有花费与上下文占用，订阅额度只有这条路拿得到。
 *  **失败一律安静返回 null** —— 为一个百分比惊动用户，比额度条空着更烦人
 *  （`quotaApi.ts` 的四条纪律第 2 条，逐字适用）。
 *
 *  env 走 `ompBaseEnv`：少设一处就会去读用户**真实的 `~/.omp`**，
 *  拿回来的是别人账号的额度，而且不报错。 */
export function readOmpUsage(host: HostPaths, timeoutMs = 8000): Promise<unknown | null> {
  const bin = ompBinPathOrNull(host)
  if (!bin || !fs.existsSync(bin)) return Promise.resolve(null)
  return new Promise((resolve) => {
    execFile(
      bin,
      ['usage', '--json'],
      { env: ompBaseEnv(host), timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err) return resolve(null)
        try {
          resolve(JSON.parse(stdout))
        } catch {
          resolve(null)
        }
      }
    )
  })
}
