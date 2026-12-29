// CLI 契约自检：把「我以为这个 CLI 长这样」写成可执行的断言，让它自己去撞。
//
// ── 要解决的是哪一类失败 ──────────────────────────────────────────────
// CLI 升级改接口时，坏法分两类。**会响的那类不用管**（headless flag 没了 →
// 进程起不来 → error 事件 → 用户立刻看见）。麻烦的全是静默那类：
//
//   `--help` 措辞变    → 模型/effort 列表解析成空 → 看起来像「没装」
//   配置结构变         → 写进去了但 CLI 不认   → agent 说「我没有这个工具」
//   常驻区文件改名     → 写进了没人读的文件     → agent 不知道自己有这些能力
//
// 三条都不报错。用户只看到「功能坏了」，看不到「为什么」。
//
// ── 三条纪律 ─────────────────────────────────────────────────────────
// 1. **探测失败必须区分「没装」和「装了但对不上」。** 现在 agent.ts 的 probeClaude
//    把两者都返回 `installed: false` —— 信息就是在那里丢掉的，后面再想补也补不回来。
// 2. **写配置前验落点、写完读回来。** 写进去 ≠ 生效。
// 3. **指纹没变就完全不出声。** 这条是「少人为监管」的关键：不要求用户定期做任何事，
//    自检在自然时机自动跑，只有真漂移了才打扰他。
//
// 这个文件只放判定逻辑，**零 import**，node --test 直接跑。
// 跑 --help、读写指纹文件那些副作用在 cliContractRun.ts。

/** 一条要在 `--help` 里找到的东西。找不到就是「装了但对不上」。 */
export interface HelpProbe {
  /** 给人看的名字，出现在提示里：「claude 的 --effort 找不到了」 */
  name: string
  /** 匹配 --help 全文的正则。**只用来判在不在，不参与解析** ——
   *  解析（比如抓出有哪些 effort 档）是 agent.ts 的事，那边失配只影响列表内容，
   *  这里失配意味着整个契约不成立。 */
  pattern: RegExp
  /** 去哪一份 help 里找。缺省 = 顶层 `<bin> --help`；给了就是 `<bin> <sub...> --help`。
   *
   *  **codex 必须分层**：`adapters/codex.ts` 真正拼上去的 `resume` / `--json` / `--sandbox` /
   *  `--skip-git-repo-check` 全在 `codex exec --help` 那一层，顶层 help 的 Commands 列表里
   *  一个都看不到（2026-11-17 实测 codex-cli 0.153.4）—— 只探顶层等于没探。 */
  sub?: string[]
}

/** 各份 help 的输出：key = 子命令参数 `join(' ')`，顶层用空串；null = 那条命令跑不起来。 */
export type HelpTexts = Record<string, string | null>

/** 老签名（单份 help）归一化成多份。留着它，调用方与既有测试都不必跟着改。 */
function textsOf(help: string | null | HelpTexts): HelpTexts {
  return help === null || typeof help === 'string' ? { '': help } : help
}

/** 这条探针该去哪份 help 里找 */
const srcKey = (p: HelpProbe): string => (p.sub ?? []).join(' ')

/** 探针命中与否。那份 help 没跑起来（null / 缺）一律算不命中 —— 子命令整个没了也是漂移。 */
const hit = (texts: HelpTexts, p: HelpProbe): boolean => {
  const t = texts[srcKey(p)]
  return typeof t === 'string' && p.pattern.test(t)
}

export interface CliContract {
  id: string
  /** 二进制名，探测与 --help 都用它 */
  bin: string
  /** 这些必须都能在 --help 里找到 */
  help: HelpProbe[]
  /** 可选能力：**不进契约判定**（缺了不算漂移、不触发回退），只记「这个版本认不认得」，
   *  给「旧 CLI 不认识的参数就别拼」用（首启 B 期任务 5 的 --permission-prompt-tool）。只探顶层 help */
  features?: HelpProbe[]
  /** 我们会写配置的文件（绝对路径）。空 = 这个 CLI 不写配置 */
  configFile?: string
  /** 我们会写常驻指引的文件（绝对路径） */
  ruleFile?: string
  /** 我们会往里放 skill 的目录（绝对路径） */
  skillDir?: string
  /**
   * 这个 CLI 把历史版本留在哪。**安装器自己维护的，我们只读不写。**
   *
   * 契约对不上时从这里挑回退目标：用户自己装过、自己用过的版本，不用下载、不碰许可证、
   * 不占安装包体积。两家布局不一样（2026-11-18 实测）：
   *   claude → `~/.local/share/claude/versions/2.1.263`，**条目本身就是可执行文件**
   *   codex  → `~/.local/share/codex/0.153.4/bin/codex`，条目是目录
   */
  versions?: {
    /** 存版本的根目录（绝对路径） */
    root: string
    /** 版本条目 → 可执行文件的相对路径；不给 = 条目本身就是可执行文件 */
    bin?: string
  }
}

/** 自检结论。**三种状态，不是布尔** —— 「没装」和「装了但对不上」必须分开，
 *  它们对用户意味着完全不同的两件事（去装 vs 我们的适配过期了）。 */
export type Verdict =
  | { k: 'absent' }
  | { k: 'ok'; version: string; fingerprint: string }
  | { k: 'drift'; version: string; fingerprint: string; missing: string[] }

/**
 * 契约指纹：版本号 + 每条 help 探针的命中情况。
 *
 * **刻意不把 --help 全文哈希进去。** 全文里有版本号、有随时会改的措辞，
 * 哈希全文等于每次小版本升级都报一次漂移 —— 那就成了狼来了，用户很快学会无视它。
 * 只记「我们依赖的那几样还在不在」，那才是真正会影响功能的东西。
 */
export function fingerprintOf(version: string, help: HelpProbe[], helpText: string | null | HelpTexts): string {
  const texts = textsOf(helpText)
  const hits = help.map((p) => `${p.name}=${hit(texts, p) ? '1' : '0'}`)
  return `${version}|${hits.join(',')}`
}

/**
 * 判定一次自检的结论。
 *
 * @param helpText  各份 help 的输出（或老签名：单份顶层 help）；顶层那份 null = 命令跑不起来
 * @param version   `<bin> --version` 的输出；跑不起来给空串
 */
export function verdictOf(contract: CliContract, helpText: string | null | HelpTexts, version: string): Verdict {
  const texts = textsOf(helpText)
  // **只有顶层 help 跑不起来才算没装。** 子命令那份跑不起来（比如 `codex exec` 整个没了）
  // 是实打实的漂移，不能被误判成「没装」—— 那会让用户去重装一个其实装着的东西。
  if (texts[''] == null) return { k: 'absent' }
  const missing = contract.help.filter((p) => !hit(texts, p)).map((p) => p.name)
  const fingerprint = fingerprintOf(version, contract.help, texts)
  return missing.length ? { k: 'drift', version, fingerprint, missing } : { k: 'ok', version, fingerprint }
}

/**
 * 这次自检要不要打扰用户。
 *
 * **只有「上次好好的、这次不对了」才出声。** 一直是 drift 的（比如用户装了个
 * 我们还没适配的老版本）第一次说过就够了，每次启动都弹是骚扰。
 * 从没记录过的（第一次自检）也不出声 —— 那不是漂移，是初次见面。
 */
export function shouldWarn(prev: string | undefined, now: Verdict): boolean {
  if (now.k !== 'drift') return false
  if (prev === undefined) return false
  return prev !== now.fingerprint
}

/**
 * 从 `--version` 的原始输出里抠出版本号。
 *
 * 两家的格式不一样，但都含一个标准三段号：
 *   claude → `2.1.263 (Claude Code)`、codex → `codex-cli 0.153.4`。
 * **抠出来是为了和磁盘上的版本目录对得上**（`~/.local/share/claude/versions/2.1.263`），
 * 回退候选就是从那里挑的 —— 原始串带着产品名，拿去比目录名永远不匹配。
 */
export function versionNumberOf(raw: string): string | null {
  const m = /\b(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.]+)?)\b/.exec(raw)
  return m ? m[1] : null
}

/** 验证通过过的版本最多记这么多个。回退只会挑最近几个 —— 更老的多半已被安装器清掉，留着只占地方。 */
export const OK_VERSIONS_MAX = 5

/** 存盘用的形状。一个 CLI 一条。 */
export interface ContractRecord {
  fingerprint: string
  /** 上次自检的时刻（ms），只为排查时看得出新鲜度 */
  checkedAt: number
  /** 上次是不是通过的 —— 用来区分「一直没适配」和「刚坏的」 */
  ok: boolean
  /**
   * **亲自验过能用**的版本号，新的在前，最多 `OK_VERSIONS_MAX` 个。
   *
   * 这是回退的候选名单：上游升级后契约对不上时，从这里挑一个仍在磁盘上的版本
   * （`~/.local/share/<cli>/versions/<版本>`）接进 Eas-Term 自己的 PATH。
   * **只记 ok 的那几次** —— 把 drift 的版本也记进来，回退就可能退到一个同样坏的版本上，
   * 用户换来换去都不好用，比不回退更糟。
   */
  okVersions?: string[]
  /** 上次自检时命中的可选能力名（CliContract.features）。没有这个字段的旧记录 = 一样都不认得 */
  features?: string[]
}

/** 这份 help 命中了哪几项可选能力。help 跑不起来 = 一项都没有 */
export function featuresOf(contract: CliContract, helpText: string | null | HelpTexts): string[] {
  const texts = textsOf(helpText)
  return (contract.features ?? []).filter((p) => hit(texts, p)).map((p) => p.name)
}

/** 这个 CLI 认不认得某项可选能力：上次自检通过、且那次记下了它。**拿不准一律 false**（调用方据此不拼参数，旧 CLI 不认识的参数会起不来） */
export function featureSupported(rec: ContractRecord | undefined, name: string): boolean {
  return !!rec && rec.ok === true && Array.isArray(rec.features) && rec.features.includes(name)
}

/**
 * 契约对不上时，挑一个回退目标。
 *
 * 两个条件缺一不可：**我们亲自验过它能用**（在 okVersions 里）且**它现在还在磁盘上**
 * （安装器可能已经清掉了）。名单本身是新的在前，所以挑到的是最近那个能用的。
 *
 * 挑不到就返回 null —— 那时候只能如实告诉用户，没有可以悄悄替换的东西。
 */
export function pickFallbackVersion(okVersions: string[] | undefined, onDisk: readonly string[]): string | null {
  if (!okVersions?.length) return null
  const have = new Set(onDisk)
  return okVersions.find((v) => have.has(v)) ?? null
}

/**
 * 距上次自检多久才值得再探一次。
 *
 * 自检只在启动后跑一次的话，**用户在 app 运行期间升级 CLI 就一直发现不了**（CLI 多半是
 * 在自己启动时检查更新的，所以升级恰恰容易发生在用过一阵之后）。但也不能每次起会话都探：
 * 那是最高频的操作，每次多跑几个子进程既慢又吵。30 分钟是个折中——升级后最多隔一次会话就跟上。
 */
export const REPROBE_AFTER_MS = 30 * 60_000

/** 要不要趁这次起会话顺手复查一遍契约。没有任何记录 = 还没探过，探。 */
export function shouldReprobe(records: Record<string, ContractRecord>, now: number): boolean {
  const times = Object.values(records).map((r) => r.checkedAt)
  if (!times.length) return true
  return now - Math.max(...times) >= REPROBE_AFTER_MS
}

/**
 * 这次起会话要不要换一个版本用。
 *
 * **只在上次自检没通过时才换。** 没记录（初次见面）、或者上次好好的，一律用 PATH 里那个 ——
 * 回退是出事之后的补救，不是常态；常态下绕开用户自己选的版本是越界。
 *
 * 返回版本号；null = 照常用默认的。
 */
export function fallbackDecision(rec: ContractRecord | undefined, onDisk: readonly string[]): string | null {
  if (!rec || rec.ok) return null
  return pickFallbackVersion(rec.okVersions, onDisk)
}

/** 合并一次自检结果到存盘记录里。没装的不写记录（下次装上是初次见面，不该报漂移）。 */
export function mergeRecord(
  prev: Record<string, ContractRecord>,
  id: string,
  v: Verdict,
  now: number,
  /** 这次命中的可选能力（featuresOf）；不给 = 不记（featureSupported 当一样都不认得） */
  features?: string[]
): Record<string, ContractRecord> {
  if (v.k === 'absent') {
    const { [id]: _drop, ...rest } = prev
    return rest
  }
  const was = prev[id]?.okVersions ?? []
  // 只有这次真的 ok 才把版本记进候选名单；drift 的那次不记（理由见 okVersions 的注释）
  const num = v.k === 'ok' ? versionNumberOf(v.version) : null
  const okVersions = num ? [num, ...was.filter((x) => x !== num)].slice(0, OK_VERSIONS_MAX) : was
  return {
    ...prev,
    [id]: {
      fingerprint: v.fingerprint,
      checkedAt: now,
      ok: v.k === 'ok',
      ...(okVersions.length ? { okVersions } : {}),
      ...(features ? { features } : {})
    }
  }
}
