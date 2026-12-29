// 把 Eas-Term 的 statusline 转发器**包在**用户原有的 statusline 外面。纯函数、零 import。
//
// ── 为什么要碰这个配置 ────────────────────────────────────────────────
// 真实的订阅额度百分比、以及与 /context 口径一致的上下文占用，只在 statusline 的
// stdin 里（2026-08-18 实测，headless 事件流里没有）。要拿到它，只能让 Claude Code
// 把那份 JSON 喂给我们的进程。
//
// ── 铁律：包装，不是替换 ──────────────────────────────────────────────
// 用户很可能已经配了自己的 statusline（本机就配着 claude-hud，命令是一长串动态
// 找最新版本目录的 bash）。**直接改写 command 等于废掉他的状态栏。**
// 所以：把原命令原样存进 EAS_STATUSLINE_WRAPPED，我们的脚本转发 stdin 给它、
// 原样吐它的输出。卸载时把原命令放回去 —— 存的是**原文**，不是我们重新拼的。
//
// 用 `_easTerm` 标记认自己那一层，和 agentHook.ts 的 TAG 同一个套路：
// 没有标记就说明这层不是我们装的，绝不动它。

export const STATUSLINE_TAG = 'eas-term-statusline'

export interface StatusLineCfg {
  type?: string
  command?: string
  /** 我们装的标记。没有它 = 这层不是我们的 */
  _easTerm?: string
  /** 被我们包起来的原命令，卸载时原样放回 */
  _easWrapped?: string
  [k: string]: unknown
}

/** 我们这一层的命令。node 解释器与脚本路径由调用方给（要保证存在的绝对路径）。
 *
 *  `runAsNode`：解释器是**应用自己的可执行文件**（找不到系统 node 时的兜底，Windows 一律如此）时必须为 true——
 *  命令里多一段 `ELECTRON_RUN_AS_NODE=1`，让它当 node 跑脚本。不带的话 Claude Code 每刷新一次状态栏就拉起一个界面实例
 *  （拿不到单实例锁就把已开的窗口抢到前台；应用没开着就整个开起来），状态栏什么都不显示——这是 0.4.149 起的旧账。
 *  用系统 node 的写法一个字节不变，所以老用户已有的配置不会因为这次改动被 planInstall 判成「过期」而改写。
 *  Windows 上 Claude Code 跑这条命令用的是 Git Bash（同 hook，见 session.ts quotedNodeCommand 的说明），`变量=值 命令` 照常生效；
 *  没装 Git Bash 时退回 PowerShell，那里本来就不认这种写法（EAS_STATUSLINE_WRAPPED 那段同样不认），不是这次引入的。 */
export function wrapperCommand(nodeBin: string, scriptPath: string, wrapped: string, opts: { runAsNode?: boolean } = {}): string {
  // 原命令经 env 传，不拼进命令行 —— 它可能包含引号、单引号、换行
  // （claude-hud 那条就有一堆嵌套引号），拼字符串必然拼坏
  return `EAS_STATUSLINE_WRAPPED=${shq(wrapped)} ${opts.runAsNode ? 'ELECTRON_RUN_AS_NODE=1 ' : ''}${shq(nodeBin)} ${shq(scriptPath)}`
}

/** 单引号包裹 + 转义内部单引号。路径/命令里有空格、中文、引号都不会把命令拆散。 */
export function shq(v: string): string {
  return `'${v.replace(/'/g, "'\\''")}'`
}

export interface PlanResult {
  /** 要写回的配置；null = 不用改（已经是想要的样子） */
  next: StatusLineCfg | null
  /** 给日志/界面的一句话 */
  reason: string
}

/**
 * 规划安装。**幂等**：已经装过就不重复包（否则会包成套娃，每刷新一次多跑一层）。
 */
export function planInstall(cur: StatusLineCfg | null | undefined, wrapperCmd: string, originalCmd: string): PlanResult {
  const installed = cur?._easTerm === STATUSLINE_TAG
  if (installed) {
    // 已经是我们的一层。只有命令本身变了（app 升级换了脚本路径）才更新，
    // 且**保留原来存的 _easWrapped** —— 不能拿现在的 command（那是我们自己）当原命令存进去
    if (cur?.command === wrapperCmd) return { next: null, reason: '已是最新，不用改' }
    return {
      next: { ...cur, type: 'command', command: wrapperCmd, _easTerm: STATUSLINE_TAG },
      reason: '更新包装层（原命令保持不变）'
    }
  }
  return {
    next: {
      ...(cur ?? {}),
      type: 'command',
      command: wrapperCmd,
      _easTerm: STATUSLINE_TAG,
      // 原来没配 statusline 时存空串 —— 卸载时据此知道该整个删掉而不是放回一个空命令
      _easWrapped: originalCmd
    },
    reason: originalCmd ? '包装用户原有的 statusline' : '用户原来没有 statusline，只装我们这层'
  }
}

/**
 * 规划卸载。**只动我们那层**：不是我们装的就一个字不碰。
 * 返回 undefined 表示「整个 statusLine 字段都该删掉」（用户原来就没有）。
 */
export function planUninstall(cur: StatusLineCfg | null | undefined): { next: StatusLineCfg | undefined; changed: boolean } {
  if (!cur || cur._easTerm !== STATUSLINE_TAG) return { next: cur ?? undefined, changed: false }
  const wrapped = typeof cur._easWrapped === 'string' ? cur._easWrapped : ''
  if (!wrapped) return { next: undefined, changed: true } // 原来就没有 → 整个删掉
  const { _easTerm, _easWrapped, ...rest } = cur
  return { next: { ...rest, type: 'command', command: wrapped }, changed: true }
}

/** 这些字符放在哪种引号里都可能出事（单引号里的 '，双引号里的 $ ` " \\，换行）：要换进去的路径里有就整条不改 */
const NEVER_IN_PATH = /['"\\`$\n\r\0]/
/** 不加引号也能原样放进 shell 命令的路径：字母数字、. _ - / + @ % : , 与非 ASCII（中文目录名）。有空格或别的元字符的，只能换进已经加了引号的位置 */
const SHELL_PLAIN = /^[A-Za-z0-9._\-/+@%:,\u0080-\uffff]+$/
/** 旧包 / 新包里的随包路径。**必须是一个路径的开头**：前面是行首、空白、引号或 `=`（`~`、`$HOME`、相对路径开头的整段不碰）；
 *  中间不跨空白、引号、反斜杠、`$`、反引号。两种：`…/X.app/Contents/Resources`（后面紧跟 agent-hooks/ 或 hooks/）、`…/X.app/Contents/MacOS/X`（应用主程序本身） */
// 引号写成 \x27（'）/ \x22（"）：brandName.test 按引号数字符串里的旧名，直接写引号会把这条正则的一段误数成字符串
const BUNDLED_PATH = /(?<=^|[\s\x27\x22=])\/(?:[^\s\x27\x22\\$`]*\/)?(?:Eas-Term|TAVO)\.app\/Contents\/(?:Resources(?=\/(?:agent-hooks|hooks)\/)|MacOS\/(?:Eas-Term|TAVO)(?=$|[\s\x27\x22]))/g

/**
 * 把命令里指向「某个本应用包」的随包脚本路径换成当前的资源目录（2026-11-30 改名 TAVO 时加；同日第二轮审查 S-3 收紧）。
 *
 * 为什么不只认 `_easTerm` 标记：真机上见过标记丢了的配置 —— Claude Code 自己改写 settings.json 时会丢掉它不认识的字段，
 * 标记没了之后我们再装一次，就又包了一层（命令里两层 EAS_STATUSLINE_WRAPPED）。只认标记的话，这种配置在旧的
 * Eas-Term.app 被删掉之后状态栏就坏了，而我们一直认不出它。
 *
 * 只动「…/Eas-Term.app/Contents/Resources/」或「…/TAVO.app/Contents/Resources/」后面紧跟 agent-hooks/ 或 hooks/ 的那一段路径，
 * 给了 `execPath` 时再加上应用主程序「…/X.app/Contents/MacOS/X」（换成 execPath；状态栏找不到系统 node 时解释器就是它），
 * 其余字符（引号、转义、套了几层、用户自己的原命令）一个不碰。没变化返回 null。
 *
 * 收紧的三条（S-3）：
 *  · 匹配点必须是一个路径的开头（行首 / 空白 / 引号 / `=` 之后；被反斜杠转义的空格不算）——以前前缀不锚定，
 *    `"/Volumes/Eas-Term 0.4.149/Eas-Term.app/…"` 会被换成 `"/Volumes/Eas-Term 0.4.149/Applications/TAVO.app/…"`，`~/Applications/…` 会被换成 `~/Applications/TAVO.app/…`；
 *  · 要换进去的路径里有引号 / 反斜杠 / 反引号 / `$` / 换行：整条不改（拼进去会破坏引号）；
 *  · 要换进去的路径带空格或别的 shell 元字符（「两个都保留」得到的 `/Applications/TAVO 2.app`）：只换紧跟在 `'` 或 `"` 后面的那几处；
 *    有一处没加引号就整条放弃——换进去会被拆成两个参数，原来能用的钩子反而被改坏，也别改出半新半旧。
 */
export function rebaseBundledScriptPaths(command: string, resourcesDir: string, execPath = ''): string | null {
  if (!command || !resourcesDir || NEVER_IN_PATH.test(resourcesDir) || (execPath && NEVER_IN_PATH.test(execPath))) return null
  let refused = false
  const next = command.replace(BUNDLED_PATH, (m: string, offset: number) => {
    const to = m.includes('/Contents/MacOS/') ? execPath : resourcesDir
    if (!to) return m
    const before = offset > 0 ? command[offset - 1] : ''
    // 前面是被反斜杠转义的空格：这里其实在一个词的中间（`My\ /Eas-Term.app/…`），不是路径开头
    if (/\s/.test(before) && offset > 1 && command[offset - 2] === '\\') return m
    if (!SHELL_PLAIN.test(to) && before !== "'" && before !== '"') {
      refused = true
      return m
    }
    return to
  })
  if (refused) return null
  return next === command ? null : next
}

/** 这条状态栏命令是不是我们的转发器（不管标记还在不在）：命令里调了随包的 eas-statusline.mjs */
export function looksLikeOurWrapper(command: string | undefined): boolean {
  return typeof command === 'string' && /\/agent-hooks\/eas-statusline\.mjs/.test(command)
}

/** 这一层还归我们管：带我们的标记，**而且**命令还是我们的转发器。
 *  只有标记、命令已经被换掉（用户或别的工具只改了 command、`_easTerm` / `_easWrapped` 原样留着——整对象合并写回的工具都会这样）不算 */
export function ownsStatusline(cur: StatusLineCfg | null | undefined): boolean {
  return cur?._easTerm === STATUSLINE_TAG && looksLikeOurWrapper(cur.command)
}

/** 标记还在、命令已经不是我们的：去掉那两个过期字段再交给 planInstall / planUninstall，按「没装过」处理。
 *  不去掉的话，打开 = 拿旧标记里存的 `_easWrapped` 当原命令、把他新配的命令丢掉；关掉 = 用旧的 `_easWrapped` 盖掉他新配的状态栏（2026-11-30 第二轮审查 S-2 同源）。
 *  不是这种情况就原样返回同一个对象 */
export function withoutStaleMarker(cur: StatusLineCfg | null | undefined): StatusLineCfg | undefined {
  if (!cur) return undefined
  if (cur._easTerm !== STATUSLINE_TAG || looksLikeOurWrapper(cur.command)) return cur
  const { _easTerm, _easWrapped, ...rest } = cur
  void _easTerm
  void _easWrapped
  return rest
}

export interface RefreshCtx {
  /** 当前的资源目录（process.resourcesPath） */
  resourcesDir: string
  /** 当前的应用主程序（process.execPath） */
  execPath: string
  /** 当前转发脚本的绝对路径（`<resourcesDir>/agent-hooks/eas-statusline.mjs`） */
  scriptPath: string
}

/**
 * 启动时刷新状态栏转发器（只由正式包、装进「应用程序」后调，见 renameMigrationRuntime.ts）：返回要写回的 statusLine，null = 不用改。
 *
 * 2026-11-30 第二轮审查 S-2：以前带标记那支是「和我们现在会生成的命令不一样就整条重写」，不看命令还是不是我们的——
 * 用户只换了 command（标记原样留着），每次启动都被改回我们的转发器、包的还是旧的 `_easWrapped`。现在：
 *  · 命令里不再是我们的随包转发脚本 → 一个字不动（带不带标记都一样）；
 *  · 是 → **只做路径替换**（rebaseBundledScriptPaths）：command 换，带标记时 `_easWrapped` 也换（它本身可能就是一层旧转发器，
 *    旧包一删里层就找不到脚本）；用户改过的部分（换了 node、加了参数）原样保留，不按我们的写法重拼；
 *  · 唯一的「重拼」：带标记、而且命令恰好是我们原样生成的「应用主程序当解释器、没带 ELECTRON_RUN_AS_NODE」那种（旧账，状态栏从来不工作、
 *    每次刷新拉起一个界面实例）→ 换成带 ELECTRON_RUN_AS_NODE=1 的写法。逐字比对，用户改过一个字就不碰。
 */
export function planStatuslineRefresh(cur: StatusLineCfg | null | undefined, ctx: RefreshCtx): StatusLineCfg | null {
  if (!cur || typeof cur.command !== 'string' || !looksLikeOurWrapper(cur.command)) return null
  const tagged = cur._easTerm === STATUSLINE_TAG
  let command = rebaseBundledScriptPaths(cur.command, ctx.resourcesDir, ctx.execPath) ?? cur.command
  let wrapped = typeof cur._easWrapped === 'string' ? cur._easWrapped : undefined
  if (tagged && wrapped) wrapped = rebaseBundledScriptPaths(wrapped, ctx.resourcesDir, ctx.execPath) ?? wrapped
  if (tagged && command === wrapperCommand(ctx.execPath, ctx.scriptPath, wrapped ?? '')) {
    command = wrapperCommand(ctx.execPath, ctx.scriptPath, wrapped ?? '', { runAsNode: true })
  }
  if (command === cur.command && wrapped === cur._easWrapped) return null
  return { ...cur, command, ...(wrapped !== undefined ? { _easWrapped: wrapped } : {}) }
}
