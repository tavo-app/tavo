/** 知识库状态。inbox 那两个字段是刻意成对的——
 *  只给数量不扎人，「最早一份放了 23 天」才让人意识到只进不出。 */
export interface WikiStatus {
  /** 用户设过位置了吗 */
  configured: boolean
  path: string | null
  /** 那个目录还在不在（可能被删了或是网络盘没挂上） */
  exists: boolean
  /** 笔记数（不含收件箱和素材里的原件） */
  notes: number
  inbox: number
  /** 收件箱里最早那份放了多少天 */
  oldestInboxDays: number | null
  hasGit: boolean
  /** 目录存在，但里面**看不到任何知识库该有的东西**（index.md / CLAUDE.md / 任一顶层目录）。
   *  用来区分两件长得一样但原因完全不同的事：
   *    · 真的是个空库（刚建、还没往里放东西）—— 那至少有骨架文件
   *    · 指错了目录、或目录读不出来（网络卷没权限、挂载失效）—— 骨架也看不到
   *  以前这两种都显示成「空知识库」，用户会以为文件被删了。真实踩过一次。 */
  looksEmpty: boolean
  /** 库根 `.eas-wiki.json` 的状态：`'none'` 没有这个文件（内置八目录库）；
   *  `'valid'` 有且合法（自定义库）；`'broken'` 文件在但读不出来 / 不是合法 JSON /
   *  校验不过。**`'broken'` 时 initWiki 不会往这个库里写任何东西**——不建目录、
   *  不改 CLAUDE.md/AGENTS.md/index.md/START-HERE.md。原因见 main/wiki/taxonomy.ts
   *  的 TaxonomyState：回落到内置分类会把这个自定义库的目录和说明书真的改写成
   *  内置形状，不可逆；宁可停手，等用户把配置改好——界面据此显示提示。 */
  taxonomyState: 'none' | 'valid' | 'broken'
  /** `taxonomyState` 为 `'broken'` 时人能看懂的原因，给界面提示用；其余状态下不出现 */
  taxonomyError?: string
}

/**
 * `wiki_query` MCP 工具的返回形状。这是知识库内容离开本机进程边界的**唯一**通道——
 * 工具本身只在 Eas-Term 注入过环境变量的终端里才会出现在 tools/list 里，
 * 所以拿到这个结果就已经证明调用方是合法的 Eas-Term 会话，不需要再额外校验。
 */
export interface WikiQueryResult {
  /** 用户压根没设过位置 —— 这种情况下别的字段都不用看 */
  configured: boolean
  exists?: boolean
  looksEmpty?: boolean
  /** 库名（不是路径：库的真实位置不暴露给模型，要读原文走 wiki_open / wiki_read） */
  base?: string
  /** 按 base 参数给了库名但没有这个库 */
  baseNotFound?: true
  /** 索引原文（全库摘要），模型自己从这里挑相关页去读 */
  index?: string
  /** 各分区在盘上的实际目录名（新库英文、老库可能是中文，不能让模型猜）。
   *  **只在内置八目录形状的库上准确** —— 见下面 library 字段的说明。 */
  dirs?: { me: string; people: string; methods: string; domains: string; projects: string; sources: string; inbox: string }
  /** 这个库是用户自定义分类的（库根有 .eas-wiki.json）。**有这个字段时，按它判断东西往哪放，
   *  忽略 dirs** —— dirs 固定是内置八目录的形状，自定义库里那七个名字对应的目录根本不存在，
   *  照着 dirs 写会凭空建出配置外的目录（Critical 1 就是这么踩的坑：wiki:archive 曾经
   *  这样凭空造出一个配置外的 sources/）。role 为 "inbox" 或 "raw" 的目录放的是原件，
   *  只读不改（同 dirs.sources/dirs.inbox 那条规则，但这里权威）。
   *  没有这个字段 = 内置八目录的库，dirs 照常有效。 */
  library?: { name: string; purpose: string; role?: 'inbox' | 'templates' | 'raw' }[]
  /** 库根有 `.eas-wiki.json`，但读不出来 / 不是合法 JSON / 校验不过。**这个字段出现时，
   *  dirs、library、index 都不会出现**——不是「没有配置」，是「有自定义配置但暂时不可信」，
   *  这两者不能用同一种回落处理：dirs 若照常给出内置八目录形状，模型会把它当真、
   *  往 dirs.me 这类配置外的目录写，把这个自定义库的目录结构写乱（且不可逆）。
   *  看到这个字段就什么都别做——不归档、不新建笔记、不管 dirs 长什么样——等用户把
   *  `.eas-wiki.json` 改好。 */
  taxonomyBroken?: true
  /** `taxonomyBroken` 为 true 时人能看懂的原因 */
  taxonomyError?: string
}

export interface WikiInboxItem {
  name: string
  path: string
  isDir: boolean
  size: number
  /** 放进来的时间 */
  at: number
}

/** 归档计划里的一条：agent 提出、用户过目后才执行 */
export interface ArchiveItem {
  /** 收件箱里的文件名 */
  name: string
  /** 归档时改成什么名字（可选，只取 basename——不接受路径成分） */
  rename?: string
  /** 打算归到哪个目录、写成哪篇笔记（给人看的，执行时不据此写文件） */
  note?: string
  /** 一句话说明为什么这么归 */
  reason?: string
}

export interface WikiCommit {
  sha: string
  at: number
  subject: string
  /** 是不是 Eas-Term 打的提交（回滚只在这些之间做） */
  mine: boolean
}

/** 知识图谱：节点=笔记，边=[[双链]] */
export interface WikiGraph {
  nodes: { id: string; title: string; tags: string[]; inbound: number; outbound: number }[]
  edges: { from: string; to: string }[]
}

/** 体检发现的一条。只有结构问题——矛盾、过期结论那种要读懂内容的，是 agent 的活 */
export interface LintFinding {
  kind: 'deadlink' | 'orphan' | 'nosummary' | 'notags' | 'stale' | 'thin' | 'noindex'
  file: string
  detail: string
  hint: string
}

/** 「是不是变成了数字仓鼠窝」的判据：放进去多少次 vs 真去问了多少次 */
export interface WikiStats {
  added: number
  ingest: number
  query: number
  lint: number
  notes: number
}

/** 搜索命中 */
export interface WikiHit {
  file: string
  title: string
  snippet: string
  /** 标题命中（排在正文命中前面——找笔记时通常是记得名字） */
  titleHit: boolean
}

/** 反向链接：哪篇笔记的哪一行引用了当前这篇 */
export interface Backlink {
  file: string
  line: number
  text: string
}

// 知识库连接表的渲染层类型（定义在 wikiBases.ts，这里转出口给 preload / 界面）
export type {
  WikiBase, WikiBaseKind, WikiBasePerm, WikiIndexState, WikiBaseView, WikiBaseOverview, WikiBaseOverviewRow, JobState, FillErrorCode, FillUsage, JobStatus,
  WikiAddBaseReason, WikiAddBaseResult, WikiUpdateBaseReason, WikiUpdateBaseResult, WikiRemoveBaseResult,
  WikiOpenObsidianResult, WikiRebuildIndexResult, WikiIndexEstimate, WikiIndexStart
} from '../wikiBases'
