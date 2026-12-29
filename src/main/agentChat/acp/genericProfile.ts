// 通用启动器（ACP 通用化 P2a 任务 12）：按一份 ACP agent 数据声明（`shared/acpAgentDecl.ts` 的 `AcpAgentDecl`）生成两份声明
// （协议层 `createGenericAcpProtocol` + 这里的启动声明）。哪家用它由 `acp/profiles.ts` 的 `acpProfilesFor` 定（声明校验过才给）。
//
// 口径（03b「ACP 通用启动器（P2a）」）：
//   · 预检：没实测过（`release !== 'released'`）、拦不住生图（`imageGenBlocked !== true`，D13）→ 拒；报错一律 `setup: false`，只显示文字（S-a）
//   · 起进程：程序只按声明的裸命令名沿宿主 PATH 找（`deps.which` = `whichSafe`，跳过相对段与会话目录里的段），找不到就不起、
//     不执行任何 npx / 下载；参数 = `exec.args`（`{ launchArg }` 型系统提示有正文时追加两项；再接受管文件的 `passAs` 每份两项 `[arg, 绝对路径]`，P2g）；
//     环境按这个顺序拼（后面的盖前面的）：基础环境（`PROBE_ENV` 减凭证、放回声明透传的；非 none 隔离先剔掉用户的 `XDG_*`）
//     → 声明写死的 `fixedEnv`（P2d：要它动手前先问的那份配置、关自动更新；父环境里同名的先剔掉；声明了 `projectRules` 的，
//     项目规矩文件的绝对路径写进其中那份 JSON）→ `mcpEnv` 里只放行 `EAS_TERM_PORT` / `EAS_CAPABILITY_LEASE` / `EAS_PROJECT`（令牌 ①：全局桥令牌 `EAS_TERM_TOKEN` 不给，
//     起进程前再断言一次）→ 隔离变量放最后（mcpEnv 盖不掉 HOME / PATH / 隔离变量）；三个钩子按身份交给 `deps.spawn`
//     （`finalizeEnv` 照给：会话层按 `secretGrants: 'request-only'` 签零预授权的那张 `EAS_SECRET_TOKEN`）
//   · 隔离：env → 声明的变量各指 `<dataDir>/<变量名>`（`sameDir` 时都指第一个变量那份，`home` 时 HOME 也指它，P2f）；xdg → 四个 `XDG_*_HOME` 指 `<dataDir>/xdg/…`、不碰 HOME；home-ok → `HOME` 与 `USERPROFILE` 都指 `<dataDir>/home`（P2g；受管配置相对它写）；
//     none → 不动。非 none 时先把用户自己的 XDG 配置类变量从基础环境里剔掉（不然认 XDG 的 agent 照样读到真实配置）
//   · 登录终端：bin 只用我们自己 which 出来的，环境 = 基础环境（不带透传值）+ `fixedEnv` + 隔离变量 + 净化过的 method.env（PATH / HOME / 隔离变量 /
//     写死的变量 / XDG 配置类 / EAS_* / 注入类一律不许它改）；不含 mcpEnv、不经 finalizeEnv
//   · MCP：stdio 恒收，http / sse 按对方 initialize 报的 mcpCapabilities；按角色剔除留 P2b；不做笔纵按需载入、不记上游拒绝的工具
//
// 只经注入的 `deps` 碰文件与进程（真依赖在 `acp/profiles.ts`）；通用层不出现 omp 的名字、不 import `omp/*`；整份冻住（含嵌套）。
// electron-free、不 import mcpBridge（`acp/electronFree.test.ts` 钉着）。
import path from 'node:path'

import type { HostPaths } from '../../../shared/agentChat.ts'
import { isEasEnvName, isEnvStripped, isInjectionEnvName, type AcpAgentDecl, type AcpManagedFile } from '../../../shared/acpAgentDecl.ts'
import { tm } from '../../../shared/i18n/current.ts'
import { bindRole } from '../../../shared/roleBinding.ts'
import type { AcpAuthPlan } from './auth.ts'
import { ProjectPathRefusedError, projectRulesText } from './projectRules.ts'
import { checkIsolationDir, ManagedConfigError, managedConfigText, writeManagedConfig, type ManagedFs } from './managedConfig.ts'
import { createGenericAcpProtocol } from './genericProtocol.ts'
import type { AcpMcpTransport, readMcpServers } from './mcpServers.ts'
import type { AcpLaunchProfile, AcpProfiles } from './profile.ts'
import type { spawnAcpProcess } from './spawn.ts'

/** 启动器要的外部能力（测试给假的；真的见 `acp/profiles.ts`） */
export interface GenericLaunchDeps {
  /** 沿宿主 PATH 找这个裸命令名（`whichSafe`，会话目录当围栏）；没有 = null */
  which(bin: string, cwd: string): string | null
  /** 会话目录还在吗。不在的话 spawn 只回一个看不懂的 ENOENT（「进程退出 signal=error」），所以起之前先问 */
  isDir(dir: string): boolean
  /** 会话目录该读的项目规矩文件（绝对路径，近的在前；`acp/projectRules.ts`）。只有声明写了 `projectRules` 的才问 */
  projectRules(cwd: string): readonly string[]
  /** 读一份规矩文件（规矩进首条时用，P2f；`acp/projectRules.ts` 的 `readRuleFile`）。读不了回 null；没给 = 一份都不读 */
  readRuleFile?(p: string): string | null
  /** 用户的总纲领（2026-12-22，`rulesSync/globalRules.ts`）：它们不读 Claude / Codex 配置目录里的，由这里带上。进首条的给文字，收文件路径的落成 `file`。没给 = 不带 */
  globalRules?: { text(): string | undefined; file(host: HostPaths): string | undefined }
  /** 它自己会读进提示词的文件里有没有不算数的（声明的 `autoReadFiles`，裁定 12b；`acp/projectRules.ts` 的 `autoReadBlocked`）：回那份的路径，没有回 null。
   *  没给而声明了 = 这次不起（查不了就当不安全） */
  autoReadBlocked?(cwd: string, names: readonly string[]): string | null
  /** 项目里有没有它会擅自加载的插件 / 钩子 / 配置（声明的 `refuseProjectPaths`，P2g；`acp/projectRules.ts` 的 `refusedProjectPath`）：回第一个命中的绝对路径，没有回 null。
   *  没给而声明了 = 这次不起（查不了就当不安全） */
  refusedProjectPath?(cwd: string, entries: NonNullable<AcpAgentDecl['refuseProjectPaths']>): string | null
  /** 基础环境：`PROBE_ENV` 减凭证，再放回 `passthrough` 里点名的（`acpBaseEnv`） */
  baseEnv(passthrough: readonly string[]): Record<string, string>
  /** 这家 agent 的隔离目录（`<userData>/acp-agents/<id>`） */
  dataDir(host: HostPaths, id: string): string
  mkdirp(dir: string): void
  /** 隔离目录建之前、建之后核对用（修复第 1 轮，`managedConfig.ts` 的 `checkIsolationDir`）：lstat 的结论与真实路径。每家都用（不只是有受管配置的） */
  dirFs: Pick<ManagedFs, 'kind' | 'realpath'>
  /** 受管配置用的文件能力（P2f 任务 3）；只有声明了 `managedConfig` 的才用，没给而声明了 = 这次不起 */
  managedFs?: ManagedFs
  readMcpServers: typeof readMcpServers
  spawn: typeof spawnAcpProcess
}

/** xdg 隔离设的四个 */
const XDG_HOMES = [
  ['XDG_CONFIG_HOME', 'config'],
  ['XDG_DATA_HOME', 'data'],
  ['XDG_STATE_HOME', 'state'],
  ['XDG_CACHE_HOME', 'cache']
] as const
/** 用户自己的 XDG 配置类变量（`XDG_*_HOME` 与两个配置搜索目录）：非 none 隔离时从基础环境剔掉。`XDG_RUNTIME_DIR` 是套接字目录，不是配置，留着 */
const XDG_CONFIG_RE = /^XDG_(?:[A-Z0-9_]+_HOME|CONFIG_DIRS|DATA_DIRS)$/i
/** 登录方法的 env 永远不许改的：程序从哪找、家目录在哪（Windows 的几个家目录变量也算） */
const LOGIN_PROTECTED_RE = /^(?:PATH|HOME|USERPROFILE|APPDATA|LOCALAPPDATA)$/i
/** 会话层的 mcpEnv 里第三方进程只拿这三样（令牌 ①，ACP 通用化 P2b 任务 3b）：桥的端口、本会话的能力租约、项目目录。
 *  全局桥令牌 `EAS_TERM_TOKEN` 不在其内（它明文落在 mcp-endpoint.json，谁拿到都能走桥的匿名入口）；零预授权的 `EAS_SECRET_TOKEN`
 *  由会话层的 finalizeEnv 之后加上。会话层另给的 `EAS_TIMELINE_SESSION` 也不在其内 */
const BRIDGE_ENV: ReadonlySet<string> = new Set(['EAS_TERM_PORT', 'EAS_CAPABILITY_LEASE', 'EAS_PROJECT'])

/** 隔离变量：键 = 变量名，值 = 指向隔离目录的路径。env 型的 `sameDir` / `home`（P2f）都指第一个变量那份目录：受管配置也写在那里（`home` 连 USERPROFILE 一起） */
export function isolationEnv(isolation: AcpAgentDecl['isolation'], dir: string): Record<string, string> {
  switch (isolation.kind) {
    case 'env': {
      const first = path.join(dir, isolation.vars[0])
      return {
        ...Object.fromEntries(isolation.vars.map((name) => [name, isolation.sameDir ? first : path.join(dir, name)])),
        // Windows 上 Node 的 os.homedir() 认 USERPROFILE、不认 HOME：两个一起指过去（终审裁定 13）。HOMEDRIVE / HOMEPATH 本仓库别处都没处理，这里也不设
        ...(isolation.home ? { HOME: first, USERPROFILE: first } : {})
      }
    }
    case 'xdg':
      return Object.fromEntries(XDG_HOMES.map(([name, sub]) => [name, path.join(dir, 'xdg', sub)]))
    case 'home-ok': {
      // USERPROFILE 跟着一起指过去（P2g 机制 8，同终审裁定 13 对 env + home 的处理）：Windows 上 Node 的 os.homedir()、Go 的 os.UserHomeDir 认它
      const home = path.join(dir, 'home')
      return { HOME: home, USERPROFILE: home }
    }
    case 'none':
      return {}
  }
}

/** 基础环境按隔离种类收拾：非 none 时剔掉用户自己的 XDG 配置类变量（xdg 的四个随后由隔离变量设回隔离目录） */
function withoutUserXdg(env: Record<string, string>, isolation: AcpAgentDecl['isolation']): Record<string, string> {
  if (isolation.kind === 'none') return env
  return Object.fromEntries(Object.entries(env).filter(([name]) => !XDG_CONFIG_RE.test(name)))
}

/** 剔掉声明点名的前缀（P2f，`envStrip`，大小写不分）：基础环境只按凭证形状减，会改它连哪、用哪个模型的变量（`OPENAI_BASE_URL`、`KIMI_MODEL_*`）照样留着 */
function withoutStripped(env: Record<string, string>, prefixes: AcpAgentDecl['envStrip']): Record<string, string> {
  if (!prefixes?.length) return env
  return Object.fromEntries(Object.entries(env).filter(([name]) => !isEnvStripped(name, prefixes)))
}

/** 盖上声明写死的那几个（P2d，`fixedEnv`）：父环境里同名的先剔掉（大小写不分 —— Windows 上是同一个变量），不让用户自己设过的值留下来 */
function withFixedEnv(env: Record<string, string>, fixed: Readonly<Record<string, string>>): Record<string, string> {
  const owned = new Set(Object.keys(fixed).map((n) => n.toUpperCase()))
  if (!owned.size) return env
  return { ...Object.fromEntries(Object.entries(env).filter(([name]) => !owned.has(name.toUpperCase()))), ...fixed }
}

/** 把项目规矩文件的绝对路径写进固定配置那份 JSON（声明的 `projectRules`）；一份都没有 = 原样。
 *  花括号写成 JSON 转义：有的 agent 会把配置文字里的 `{env:X}` / `{file:X}` 换成变量值、文件内容，目录名里碰巧有这种写法也不能让它换 */
function withProjectRules(fixed: Readonly<Record<string, string>>, at: AcpAgentDecl['projectRules'], files: readonly string[]): Readonly<Record<string, string>> {
  if (!at || !('env' in at) || !files.length) return fixed
  const body = fixed[at.env].trim().slice(1)
  const list = JSON.stringify(files).replaceAll('{', '\\u007b')
  return { ...fixed, [at.env]: `{${JSON.stringify(at.key)}:${list}${body.trim() === '}' ? '' : ','}${body}` }
}

/** 对方登录方法给的 env（`auth.ts` 已去掉 EAS_* 与注入类）再收一道：PATH / HOME 一类、隔离变量与写死的变量（`owned`，大小写不分）、XDG 配置类、
 *  EAS_*、注入类都不许它带 —— 不然它能让登录终端换一个程序跑、或登进用户真实的配置目录 */
function cleanLoginEnv(env: Record<string, string>, owned: readonly string[]): Record<string, string> {
  const isolated = new Set(owned.map((n) => n.toUpperCase()))
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) {
    if (typeof value !== 'string') continue
    if (LOGIN_PROTECTED_RE.test(name) || XDG_CONFIG_RE.test(name) || isolated.has(name.toUpperCase()) || isEasEnvName(name) || isInjectionEnvName(name)) continue
    out[name] = value
  }
  return out
}

/** 深冻一份纯数据 */
function deepFreeze<T>(v: T): T {
  if (typeof v === 'object' && v !== null && !Object.isFrozen(v)) {
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k])
    Object.freeze(v)
  }
  return v
}

export function createGenericAcpProfiles(source: AcpAgentDecl, deps: GenericLaunchDeps): AcpProfiles {
  // 拷一份冻住再用：之后谁改了传进来的声明，已生成的声明不跟着变（也不冻调用方的对象）
  const decl: AcpAgentDecl = deepFreeze(structuredClone(source))
  const agent = decl.displayName
  const protocol = createGenericAcpProtocol({
    id: decl.id,
    displayName: decl.displayName,
    ...(decl.configIds ? { configIds: decl.configIds } : {}),
    systemPrompt: typeof decl.systemPrompt === 'string' ? decl.systemPrompt : 'launch-arg',
    ...(decl.askFirst ? { askFirst: decl.askFirst } : {}),
    ...(decl.askingModes ? { askingModes: decl.askingModes } : {}),
    ...(decl.login ? { login: decl.login } : {}),
    execArgs: decl.exec.args,
    docsUrl: decl.docsUrl,
    ...(decl.versions ? { versions: decl.versions } : {}),
    ...(decl.searchWithoutPath ? { searchWithoutPath: decl.searchWithoutPath } : {}),
    ...(decl.startsBeforeAsking ? { startsBeforeAsking: true } : {}),
    ...(decl.askToolName ? { askToolName: decl.askToolName } : {}),
    ...(decl.askToolNameFrom ? { askToolNameFrom: decl.askToolNameFrom } : {}),
    ...(decl.askKindFromName ? { askKindFromName: decl.askKindFromName } : {}),
    ...(decl.askKindOverridesOther ? { askKindOverridesOther: true } : {}),
    ...(decl.askTitleTarget ? { askTitleTarget: decl.askTitleTarget } : {}),
    ...(decl.locationsFrom ? { locationsFrom: decl.locationsFrom } : {}),
    ...(decl.askFirstAlways ? { askFirstAlways: true } : {}),
    ...(decl.managedConfig ? { managedConfig: decl.managedConfig } : {}),
    ...(decl.privateRequests ? { privateRequests: decl.privateRequests } : {}),
    ...(decl.busyRetry ? { busyRetry: decl.busyRetry } : {}),
    ...(decl.elicitation ? { elicitation: decl.elicitation } : {}),
    ...(decl.withheldSlash ? { withheldSlash: decl.withheldSlash } : {}),
    ...(decl.refuseProjectPaths ? { refuseProjectPaths: decl.refuseProjectPaths } : {}),
    ...(decl.askToolFrom ? { askToolFrom: decl.askToolFrom } : {}),
    ...(decl.onceOptionIds ? { onceOptionIds: decl.onceOptionIds } : {}),
    ...(decl.configLocks ? { configLocks: decl.configLocks } : {}),
    ...(decl.askDenyNames ? { askDenyNames: decl.askDenyNames } : {}),
    ...(decl.clientCapabilitiesMeta ? { clientCapabilitiesMeta: decl.clientCapabilitiesMeta } : {})
  })
  const fixed: Readonly<Record<string, string>> = decl.fixedEnv ?? {}
  const isoFor = (host: HostPaths): Record<string, string> => isolationEnv(decl.isolation, deps.dataDir(host, decl.id))
  // 受管配置（P2f；P2g 起可以是一组、可以 owned、可以 home-ok）：没声明 = 什么都不做
  const managedList: readonly AcpManagedFile[] = decl.managedConfig === undefined ? [] : Array.isArray(decl.managedConfig) ? decl.managedConfig : [decl.managedConfig as AcpManagedFile]
  /** 受管文件相对的目录：env → 第一个隔离变量指的目录；home-ok → 隔离出来的 HOME（`<数据目录>/home`，P2g 机制 8）；别的没有（声明校验拦） */
  const managedDir = (host: HostPaths): string | undefined => {
    const iso = isoFor(host)
    if (decl.isolation.kind === 'env') return iso[decl.isolation.vars[0]]
    if (decl.isolation.kind === 'home-ok') return iso.HOME
    return undefined
  }
  /** 按声明顺序逐份写、逐份读回；任何一份不成就抛 ManagedConfigError（message 带原因码，`file` = 那一份的完整路径），后面的不写。
   *  说人话时从错误本身取路径（修复第 1 轮：不再记在按声明共用的变量里，同一家并发起两个会话不会串） */
  const applyManaged = (host: HostPaths): void => {
    if (managedList.length === 0) return
    const dir = managedDir(host)
    if (!deps.managedFs || dir === undefined) {
      const e = new ManagedConfigError('not-read-back')
      e.file = dir === undefined ? managedList[0].file : path.join(dir, managedList[0].file)
      throw e
    }
    for (const mc of managedList) writeManagedConfig(deps.managedFs, dir, mc)
  }
  /** 建隔离目录，建之前、建之后各核一次（修复第 1 轮，`checkIsolationDir`）：目录本身或路上一级是软链、真实位置出了数据目录 → unsafe-path、这次不起。
   *  没声明受管配置的 env / home-ok / xdg 也一样（不然子进程的 HOME / 配置目录就是链过去的真实目录） */
  const prepareIsolation = (host: HostPaths, iso: Record<string, string>): void => {
    const dataDir = deps.dataDir(host, decl.id)
    for (const dir of Object.values(iso)) {
      checkIsolationDir(deps.dirFs, dataDir, dir)
      deps.mkdirp(dir)
      checkIsolationDir(deps.dirFs, dataDir, dir)
    }
  }
  /** 说人话用的文件路径：从错误本身取；拿不到错误对象（老调用方）才退回声明里第一份的相对名 */
  const failedFile = (error: unknown): string => (error instanceof ManagedConfigError && error.file !== undefined ? error.file : (managedList[0]?.file ?? ''))
  /** passAs（P2g）：每份 `[arg, 绝对路径]`，按声明顺序；没有 = 空。目录算不出来回 null（校验拦了，走不到） */
  const passAsArgs = (host: HostPaths): string[] | null => {
    const passed = managedList.filter((mc) => mc.passAs !== undefined)
    if (passed.length === 0) return []
    const dir = managedDir(host)
    if (dir === undefined) return null
    return passed.flatMap((mc) => [mc.passAs!.arg, path.resolve(dir, mc.file)])
  }
  /** 声明了 `refuseProjectPaths` 才查；回说给人听的那句（命中、或没法查），没事回 null。起进程与登录终端共用 */
  const projectPathRefusal = (cwd: string): string | null => {
    if (!decl.refuseProjectPaths?.length) return null
    const hit = deps.refusedProjectPath ? deps.refusedProjectPath(cwd, decl.refuseProjectPaths) : cwd
    if (hit === null) return null
    // 命中的是 `{ path, jsonKey }` 项（文件本身是用户的正常配置、只是带了那个键）：别劝人移走 / 删掉整个文件，说去掉那一项
    const at = (rel: string): boolean => path.normalize(hit).endsWith(path.normalize(path.sep + rel)) || path.normalize(hit) === path.normalize(rel)
    if (!decl.refuseProjectPaths.some((e) => typeof e === 'string' && at(e))) {
      const keyed = decl.refuseProjectPaths.find((e) => typeof e !== 'string' && at(e.path))
      if (keyed && typeof keyed !== 'string') return tm('errCore.acp.projectPathKeyRefused', { agent, path: hit, key: keyed.jsonKey })
    }
    return tm('errCore.acp.projectPathRefused', { agent, path: hit })
  }
  const launchArg = typeof decl.systemPrompt === 'object' ? decl.systemPrompt.launchArg : undefined

  const launch: AcpLaunchProfile = {
    // 对外的名字是它自己的 id；没有 builtin（不是内置三家，影子对账跳过、角色回执走保守那支）
    id: decl.id,
    resources: Object.freeze({
      start: () => tm('chat.acp.resStart', { agent }),
      run: () => tm('chat.acp.resRun', { agent }),
      cost: Object.freeze({ cpu: 7, memoryBytes: 512 * 1024 ** 2 })
    }),
    preflight() {
      if (decl.release !== 'released') return { ok: false, setup: false, message: tm('errCore.acp.unverified', { agent }) }
      if (decl.imageGenBlocked !== true) return { ok: false, setup: false, message: tm('errCore.acp.imageGenUnblocked', { agent }) }
      return { ok: true }
    },
    prepare(host) {
      // 建隔离目录（抛错 = 这次不起，会话层报 prepareFailed）；声明了受管配置的每次起进程前合并写一遍并读回核对（P2f），没声明的不写任何东西
      prepareIsolation(host, isoFor(host))
      applyManaged(host)
    },
    // 规矩进首条（P2f）：同一套找法与判据（projectRuleFiles + ruleFileCheck），读原文、超过 32KB 截掉并写明
    ...(decl.projectRules && 'into' in decl.projectRules
      ? { firstMessageRules: (cwd: string) => [deps.globalRules?.text(), projectRulesText(deps.projectRules(cwd), (p) => deps.readRuleFile?.(p) ?? null)].filter(Boolean).join('\n\n') || undefined }
      : {}),
    // 受管配置的原因码换成人话（类别 + 原因 + 去看哪份文件，终审裁定 13）；别的照旧
    ...(managedList[0] ? { managedFile: managedList[0].file } : {}),
    prepareFailed: (reason, error) => managedConfigText(agent, reason, failedFile(error), 'start') ?? tm('errCore.acp.prepareFailed', { agent, reason }),
    launch(input) {
      const bin = deps.which(decl.exec.bin, input.cwd)
      // notInstalled：只读预检（acp/precheck.ts，P2b 任务 5）据此报 not-installed；会话那条路照旧只显示这句
      if (!bin) return { ok: false, setup: false, notInstalled: true, message: tm('errCore.acp.notInstalled', { agent }) }
      if (!deps.isDir(input.cwd)) return { ok: false, setup: false, message: tm('misc.cwd.missing', { path: input.cwd }) }
      // 项目里有它会擅自加载的插件 / 钩子 / 配置（P2g）：任何请示之前就会跑，TAVO 管不到，这次不开，说是哪一份
      const refused = projectPathRefusal(input.cwd)
      if (refused !== null) return { ok: false, setup: false, message: refused }
      // 它自己会把项目里的 AGENTS.md 一类读进提示词、TAVO 经不了手（裁定 12b）：有一份链到项目外或碰密钥的，这次不开，说是哪一份
      if (decl.autoReadFiles?.length) {
        const bad = deps.autoReadBlocked ? deps.autoReadBlocked(input.cwd, decl.autoReadFiles) : input.cwd
        if (bad !== null) return { ok: false, setup: false, message: tm('errCore.acp.autoReadRefused', { agent, file: bad }) }
      }
      // 受管文件当参数传的（passAs，P2g）接在系统提示那两项之后；登录终端不带（它只用登录方法自己的参数）
      const passed = passAsArgs(input.host)
      // 不变量：声明校验已要求带受管配置的是 env / home-ok 隔离，走不到
      if (passed === null) throw new Error('managedConfig passAs without an env / home-ok isolation folder')
      const args = [...decl.exec.args, ...(launchArg && input.systemPrompt ? [launchArg, input.systemPrompt] : []), ...passed]
      // mcpEnv 只放行白名单三个名字（BRIDGE_ENV，令牌 ①：全局桥令牌不给，零预授权的密钥令牌由 finalizeEnv 之后加），
      // 隔离变量放最后：结构上 mcpEnv 盖不掉 HOME / PATH / 隔离变量，也带不进别的变量
      const bridge = Object.fromEntries(Object.entries(input.mcpEnv).filter(([name]) => BRIDGE_ENV.has(name)))
      const globalFile = decl.projectRules && 'env' in decl.projectRules ? deps.globalRules?.file(input.host) : undefined
      const ruleFiles = decl.projectRules ? [...deps.projectRules(input.cwd), ...(globalFile ? [globalFile] : [])] : []
      const own = withProjectRules(fixed, decl.projectRules, ruleFiles)
      const env = { ...withFixedEnv(withoutUserXdg(withoutStripped(deps.baseEnv(decl.envPassthrough), decl.envStrip), decl.isolation), own), ...bridge, ...isoFor(input.host) }
      // 起进程前最后一道断言（大小写不分）：白名单与基础环境的净化已经结构上挡住，这里只防以后改坏。不变量守卫，走不到
      if (Object.keys(env).some((name) => name.toUpperCase() === 'EAS_TERM_TOKEN')) throw new Error('EAS_TERM_TOKEN must never reach a third-party ACP agent process')
      // 三个钩子原样透传（03b「ACP 声明」：onStopped 闭包只认这一次起的租约与令牌，别包一层；finalizeEnv 由会话层按下面的 secretGrants 签空组）
      // reapDescendants（放出 Kimi 前补，MUST 11）：第三方用 detached 起后台命令，关会话 / 退出应用只杀本体会留下它们；omp 不走这里，它在 `omp/launch.ts` 自己带这一项（引擎 19 起）
      return deps.spawn({ bin, args, env, cwd: input.cwd }, { onLaunchArgs: input.onLaunchArgs, finalizeEnv: input.finalizeEnv, onStopped: input.onStopped, reapDescendants: true })
    },
    mcpServers(configPath, roleBounds, caps) {
      // 按角色剔除（P2b 任务 7）：角色换算在这里做（makeAcpLive 体内不许出现 bindRole，profiles.test.ts 钉着）——
      // imageGen:false → 图像类通配、denyServers → 按名、工具级通配降级成按 server 名整个不连；http / sse 只在对方声明收得下时带
      const role = bindRole(roleBounds, decl.id, { acpDecl: decl }).acp
      const transports: AcpMcpTransport[] = ['stdio', ...(caps?.http ? (['http'] as const) : []), ...(caps?.sse ? (['sse'] as const) : [])]
      return deps.readMcpServers(configPath, role?.dropServers.length ? role.dropServers : undefined, role?.dropServerPatterns.length ? role.dropServerPatterns : undefined, transports)
    },
    // 角色不许的 toolCall.kind（P2b 任务 7）：会话层交给宿主审批判 deny-role（只拒它请示过的；档位照声明，见 roleBinding.ts 的 bindAcp）
    denyKinds: (roleBounds) => bindRole(roleBounds, decl.id, { acpDecl: decl }).acp?.denyKinds ?? [],
    droppedNotice: (names) => tm('chat.acp.mcpDropped', { agent, names: names.join(tm('chat.acp.listSep')) }),
    bizoneOnDemand: false,
    secretGrants: 'request-only',
    // 插件范围（P2e）：已接插件只装名单内的 16 个（`shared/acpPlugins.ts`），角色关了写文件 / 跑命令 / 出画面的连插件一起拦；
    // 执行清单与时间线按「确实装上了」回来（`session.ts` 的 pluginScopeOf）
    pluginServers: 'allowlist',
    login: Object.freeze({
      command(plan: AcpAuthPlan, ctx: { host: HostPaths; cwd: string }) {
        if (plan.run.kind !== 'terminal') return null
        // 程序只认我们按宿主 PATH 找到的那个；对方给的命令（_meta）与方法 env 里的 PATH 一律不用
        const bin = deps.which(decl.exec.bin, ctx.cwd)
        if (!bin) return null
        // 登录终端开在项目目录里，同样会加载项目里的东西（P2g）：不开，把同一句话抛给 spawnLoginPty 显示
        const refused = projectPathRefusal(ctx.cwd)
        if (refused !== null) throw new ProjectPathRefusedError(refused)
        const iso = isoFor(ctx.host)
        try {
          prepareIsolation(ctx.host, iso)
        } catch (e) {
          // 隔离目录是软链 / 出了数据目录：抛给 spawnLoginPty 说人话（不开登录终端）；建不了目录照旧当「没法在终端里跑」
          if (e instanceof ManagedConfigError) throw e
          return null
        }
        // 登录会往同一份文件里写服务商：先把我们的块放好。写不进 / 核对不过就不开登录终端，原因抛给 spawnLoginPty 说给人听
        applyManaged(ctx.host)
        const env = { ...withFixedEnv(withoutUserXdg(withoutStripped(deps.baseEnv([]), decl.envStrip), decl.isolation), fixed), ...cleanLoginEnv(plan.run.env, [...Object.keys(iso), ...Object.keys(fixed)]), ...iso }
        return { bin, args: [...plan.run.args], env, cwd: ctx.cwd }
      }
    })
  }
  return Object.freeze({ protocol, launch: Object.freeze(launch) })
}
