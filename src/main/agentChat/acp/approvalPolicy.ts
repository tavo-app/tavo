import fs from 'node:fs'
import path from 'node:path'
import { promptMayAsk, type TurnOrigin } from '../turnOrigin.ts'
// 只 import、不改：fsReadGuard.ts 只引 node:path，不破坏 electron-free。`within` 按平台折叠大小写、规整 macOS 的 Data 卷前缀
import { sensitiveDirs, sensitiveFiles, within as fsWithin } from '../../fileAccess/fsReadGuard.ts'
import { projectSecretFile } from '../../attachments/credentials.ts'

/**
 * 一次审批最多认多少条位置（去重后）。每条都要同步判敏感 + realpath，判定在主进程里做：不封顶的话对方一条几千项的请求
 * 就能把所有窗口卡住几秒（最终评审 B 的 I1，实测 2000 条约 10 秒）。超过 → 整条不自动放行，一次 realpath 都不做。
 * 翻译器收 `locations` 时最多留 `MAX_LOCATIONS + 1` 条（多出的那一条让这里认得出「超了」）
 */
export const MAX_LOCATIONS = 64

/** 审批结论的全部取值：放行 / 弹卡问 / 拒（七种原因；`deny-error` 不由本函数产，留给调用方在判定抛错时用）。
 *  联合类型从它派生，transport 认结论的集合也由它建 —— 新增结论只改这一处（W3a-1 的 T7） */
export const ACP_APPROVAL_VERDICTS = Object.freeze(['allow', 'ask', 'deny-origin', 'deny-outside', 'deny-nowhere', 'deny-mode', 'deny-sensitive', 'deny-role', 'deny-error'] as const)

/** 审批结论（见 `ACP_APPROVAL_VERDICTS`） */
export type AcpApprovalVerdict = (typeof ACP_APPROVAL_VERDICTS)[number]

/** 工作区软链扫描的结果（会话层按 `acp/symlinkScan.ts` 攒好传进来；路径都在 realpath(根) 底下写） */
export interface AcpLinkScan {
  /** 会话层压根没有扫描视图的兜底（不该发生）：所有根一律按「没扫完」。会话层的视图（`trackLinkScans`）从不翻它——
   *  还没出结果的根只把它自己原样记进 `unscanned`（修正第 1 轮，复核 Important 1） */
  pending: boolean
  /** realpath 落进敏感名单（或装着名单里某一项）的软链所在路径 */
  sensitive: readonly string[]
  /** 超出深度 / 条目 / 耗时上限、或读不了，没扫完的子树 */
  unscanned: readonly string[]
}

export interface AcpApprovalCtx {
  /** Main-only Bot witness; owner label alone is not interactive authority. */
  botInteractive?:boolean
  /** 这一轮从哪发的（请求到达那一刻读 `live.turnOrigin`，不在握手时缓存） */
  origin: TurnOrigin | undefined
  owner: string | undefined
  role: string | undefined
  /** 不许它换模式（有角色、或 owner 是定时 / 团队） */
  locked: boolean
  /** 工作区：项目目录 + 这段对话的附件暂存目录 */
  roots: readonly string[]
  /** `roots` 里装着用户亲手附上的文件的那个（附件暂存目录）：真实路径在它里面的，不按 `.env` / 私钥 / 凭证的文件名再问一次。不给 = 没有 */
  attached?: string
  /** 所有可能的家目录（会话层传 `[homedir(), applicationHome()]`，同 `conversationAssetsIpc.ts`）：判敏感位置、判「根是不是家目录或它的祖先」 */
  homes: readonly string[]
  platform: NodeJS.Platform
  /** 不给 = `fs.realpathSync.native`，抛错回 null */
  realpath?: (p: string) => string | null
  /** `read` 的位置是不是文件夹（P2d）。不给 = `fs.statSync`，问不出来按是（只往紧里走） */
  isDir?: (p: string) => boolean
  /** 角色不许的 `toolCall.kind`（启动声明的 `denyKinds(live.rec.roleBounds)`，P2b 任务 7）。不给 / 空 = 今天 */
  denyKinds?: readonly string[]
  /** 工作区软链扫描（只对第三方会话，P2b 任务 7）。不给 = 今天（omp 不走宿主审批，本来就到不了这里） */
  linkScan?: AcpLinkScan
}

function defaultRealpath(p: string): string | null {
  try {
    return fs.realpathSync.native(p)
  } catch {
    return null
  }
}

function defaultIsDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory()
  } catch {
    return true
  }
}

/** p 是不是 root 本身或在它下面：按路径分隔符边界比（`/a/b` 不在 `/a/bc` 里） */
function within(p: string, root: string): boolean {
  if (p === root) return true
  const base = root.endsWith(path.sep) ? root : root + path.sep
  return p.startsWith(base)
}

/** macOS 的 Data 卷 firmlink 前缀：`/System/Volumes/Data/Users/a` 就是 `/Users/a` */
const DARWIN_DATA = '/System/Volumes/Data'

/** 不规整、只按平台折叠大小写的「child 在 parent 之下（含自己）」 */
function rawWithin(child: string, parent: string, platform: NodeJS.Platform): boolean {
  const api = platform === 'win32' ? path.win32 : path.posix
  const fold = (p: string): string => (platform === 'darwin' || platform === 'win32' ? p.toLowerCase() : p)
  const c = fold(api.normalize(child))
  const p = fold(api.normalize(parent)).replace(/[\\/]+$/, '')
  return c === p || c.startsWith(p + api.sep)
}

/** container 是否装着 target（target 在 container 之下或就是它）。先按 fsReadGuard 的 `within`（规整 Data 卷前缀、折叠大小写）比；
 *  darwin 上再拿 target 的 Data 卷写法原样比一次 —— `within` 会把 container 里的 Data 卷前缀规整掉，`/System/Volumes` 这类
 *  Data 卷的上层目录它认不出来装着 `/System/Volumes/Data/Users/x` */
function contains(container: string, target: string, platform: NodeJS.Platform): boolean {
  if (fsWithin(target, container, platform)) return true
  return platform === 'darwin' && target.startsWith('/') && rawWithin(DARWIN_DATA + target, container, platform)
}

/** a 与 b 重叠：一个装着另一个（含相等） */
function overlaps(a: string, b: string, platform: NodeJS.Platform): boolean {
  return contains(a, b, platform) || contains(b, a, platform)
}

/** 「这个位置碰得到凭证 / 密钥吗」：落在名单某一项之下、或本身装着某一项。名单（`fsReadGuard.ts` 的敏感目录 + 敏感文件）在这里拼一次，
 *  返回的判断可反复调。宿主审批与软链扫描（`acp/symlinkScan.ts`）用同一份 —— 别各拼一份 */
export function secretHolder(homes: readonly string[], platform: NodeJS.Platform): (p: string) => boolean {
  const secrets = [...sensitiveDirs(homes, platform), ...sensitiveFiles(homes, platform)]
  return (p) => secrets.some((d) => fsWithin(p, d, platform) || contains(p, d, platform))
}

/** 路径里有一段就叫 `~`：有的 agent（OpenCode）自己把开头的 `~` 展开成真家目录去读、去搜，报给我们的位置却是 `<会话目录>/~/…`。
 *  项目里碰巧（或有人故意）放一个叫 `~` 的文件夹，这个位置看着就在工作区里 —— 一律当成碰得到家目录 */
const namesHome = (p: string): boolean => p.split(/[\\/]/).includes('~')

export function decideAcpApproval(ask: { toolKind?: string; locations?: readonly string[]; freeTool?: 'any' | 'desk' }, ctx: AcpApprovalCtx): AcpApprovalVerdict {
  const kind = ask.toolKind
  // 角色不许的：不论来源、在弹卡询问之前（P2b 任务 7）。denyKinds 只会有 edit / delete / move / execute，读 / 搜索 / 思考不受影响。
  // kind 先去空格、转小写再比（对方申报成 `Edit` / ` edit ` / `EXECUTE` 也拒；口径同 actionWatch 的 noteKind，最终评审 B 的 M1）。
  // 归一只用在这一判（只往紧里走）：下面 think / read / search / switch_mode 照旧按原样比——归一了会把 `READ` 送进自动放行那条，反而放宽。
  // 申报成 other / 不带 kind 的认不出是改文件，维持今天：电脑前弹卡、别的来源拒（不把 other 一律拒掉：各家 MCP 工具调用多半申报成 other）
  const roleKind = typeof kind === 'string' ? kind.trim().toLowerCase() : ''
  if (roleKind && ctx.denyKinds?.includes(roleKind)) return 'deny-role'
  if (kind === 'think') return 'allow'
  const mayAsk = promptMayAsk({ origin: ctx.origin, owner: ctx.owner, role: ctx.role, botInteractive:ctx.botInteractive })
  if (kind === 'read' || kind === 'search') {
    const raw = ask.locations ?? []
    if (!raw.length) return mayAsk ? 'ask' : 'deny-nowhere'
    // 先去重、判条数，再做任何文件系统调用（连家目录、根都不 realpath）：超过上限整条不自动放行（最终评审 B 的 I1）
    //    不同的凑够 MAX_LOCATIONS + 1 条就停：几十万项的列表只扫到够数为止
    const seen = new Set<string>()
    for (const loc of raw) {
      seen.add(loc)
      if (seen.size > MAX_LOCATIONS) return mayAsk ? 'ask' : 'deny-outside'
    }
    const locs = [...seen]
    const rp = ctx.realpath ?? defaultRealpath
    const real = (p: string): string | null => {
      try {
        return rp(p)
      } catch {
        return null
      }
    }
    // 家目录：原样 + realpath 两种写法都算（家目录路径上有符号链接时只比一种会漏）
    const homes = new Set<string>()
    for (const h of ctx.homes) {
      if (typeof h !== 'string' || !path.isAbsolute(h)) continue
      homes.add(h)
      const hr = real(h)
      if (hr) homes.add(hr)
    }
    const homeList = [...homes]
    // ① 先判敏感（复核收紧）：任一 location 的原样或 realpath 命中宿主的凭证 / 密钥名单（`fsReadGuard.ts`，读文件通道同一份）→ 不自动放行，
    //    哪怕它在工作区之内（项目就是 ~/.ssh、或工作区里有符号链接指进 ~/.aws）
    //    位置本身「装着」敏感目录（对 ~ 或 ~/.config 做 search）也算 —— 搜下去就进了 ~/.ssh / gcloud
    //    敏感目录与敏感文件都算（`.codex/auth.json`、`.claude/.credentials.json` 只在文件名单里：对 `~/.codex` 做 search 会带出 auth.json）
    const holdsSecret = secretHolder(homeList, ctx.platform)
    const secrets = [...sensitiveDirs(homeList, ctx.platform), ...sensitiveFiles(homeList, ctx.platform)]
    const given = ctx.attached ? real(ctx.attached) : null
    const sensitive = locs.some((loc) => {
      if (typeof loc !== 'string' || !path.isAbsolute(loc)) return false
      if (namesHome(loc)) return true
      const lr = real(loc)
      if (holdsSecret(loc) || (lr && holdsSecret(lr))) return true
      // 用户自己附上的：附上就是要给它看，而且从手机附的弹不了卡、会直接被拒。按真实路径认，暂存目录里指出去的软链不算
      if (given && lr && lr !== given && within(lr, given)) return false
      return projectSecretFile(loc, ctx.platform) || (!!lr && projectSecretFile(lr, ctx.platform))
    })
    if (sensitive) return mayAsk ? 'ask' : 'deny-sensitive'
    // ② 自动放行的根：realpath 过，且不是 /、不装着任何家目录（= 不是家目录本身或它的祖先）、不装着任何敏感目录或敏感文件
    //    （项目开在家目录、~/.config、~/Library、/System/Volumes 上 = 凭证都成了「工作区」，太宽）
    const roots: string[] = []
    for (const r of ctx.roots) {
      if (typeof r !== 'string' || !path.isAbsolute(r)) continue
      const rr = real(r)
      if (!rr || path.parse(rr).root === rr) continue
      if (homeList.some((h) => contains(rr, h, ctx.platform)) || secrets.some((d) => contains(rr, d, ctx.platform))) continue
      roots.push(rr)
    }
    // ③ 软链扫描（search 的每条位置；read 只看是文件夹的那几条，P2d）：搜下去会碰到指进敏感名单的软链、或碰到没扫完的子树 → 不自动放行。原样与 realpath 两种写法都比
    //    （扫描结果按 realpath(根) 写；对方给的路径可能是软链那头的写法）。会话层把还没出结果的根原样记进 unscanned，根本身可能是软链写法，
    //    落在工作区根上的那几项再按 realpath 记一份（只 realpath 根，不逐条 realpath 扫描结果）。没有视图的兜底（pending）：整个工作区都算没扫完
    const scan = ctx.linkScan
    if (scan) {
      const unscannedRoots = ctx.roots.filter((r) => typeof r === 'string' && scan.unscanned.includes(r)).map((r) => real(r)).filter((p): p is string => !!p)
      const risky = [...scan.sensitive, ...scan.unscanned, ...unscannedRoots, ...(scan.pending ? roots : [])]
      const touches = (loc: unknown): boolean => {
        if (typeof loc !== 'string' || !path.isAbsolute(loc)) return false
        const lr = real(loc)
        const forms = [loc, lr].filter((p): p is string => !!p)
        if (!forms.some((p) => risky.some((r) => overlaps(p, r, ctx.platform)))) return false
        // 放在最后问：没有可疑的地方就不多碰一次文件系统
        return kind === 'search' || (ctx.isDir ?? defaultIsDir)(lr ?? loc)
      }
      if (risky.length && locs.some(touches)) {
        // 工作区外的照旧算越界（下面那条），这里只收紧工作区之内本来会自动放行的
        const insideAny = locs.some((loc) => typeof loc === 'string' && path.isAbsolute(loc) && (() => { const lr = real(loc); return !!lr && roots.some((r) => within(lr, r)) })())
        if (insideAny) return mayAsk ? 'ask' : 'deny-sensitive'
      }
    }
    const inside = (loc: unknown): boolean => {
      if (typeof loc !== 'string' || !loc || !path.isAbsolute(loc)) return false
      const lr = real(loc)
      return !!lr && path.isAbsolute(lr) && roots.some((r) => within(lr, r))
    }
    if (locs.every(inside)) return 'allow'
    return mayAsk ? 'ask' : 'deny-outside'
  }
  if (kind === 'other' && (ask.freeTool === 'any' || (ask.freeTool === 'desk' && mayAsk))) return 'allow'
  if (ctx.locked && kind === 'switch_mode') return 'deny-mode'
  return mayAsk ? 'ask' : 'deny-origin'
}
