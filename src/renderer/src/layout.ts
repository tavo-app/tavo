// 终端分屏布局：二叉分割树 + 扁平化矩形计算。
// 所有终端叶子以绝对定位渲染在同一容器里，分屏/调整比例只改坐标，
// 不改变 React 元素层级，从而保证 xterm 实例永不重挂载、滚动缓冲不丢失。

// Blender 式编辑器区域：每个叶子是一个"面板"，可通过下拉框切换功能类型。
// 源代码管理不占主面板（它在侧栏「版本」标签里），但 Git diff 会作为一种“代码面板”
// 开在主区域——code 面板带 diff 参数时渲染 DiffView，否则渲染普通只读 CodeView。
// 'history'(SourceTree 式 Git 历史) 和 'chat'(Claude Code 对话导航) 都是大视图，
// 分别从侧栏「版本」和终端头部按钮打开，不出现在面板下拉框里。
// 'agent'(通用 AI CLI 对话，见 features/agentChat/) 同属这一类——它唯一的创建入口是
// 子项目 C 的画布默认节点（新建项目时落一个空态），同样不出现在面板下拉框里；
// 但仍要在 store/tabsSlice.ts 的 setPaneKind 分支里补全，否则这个联合类型一扩员，
// 那个函数的穷尽匹配就编译不过。
// 'dict'(专业名词词典) 从面板下拉框打开：查词条 → 点击把实现逻辑插入活动终端光标处。
export type PaneKind =
  | 'terminal'
  | 'code'
  | 'image'
  | 'history'
  | 'chat'
  | 'agent'
  | 'botOrder'
  | 'botConversation'
  | 'botMember'
  | 'dict'
  | 'web'
  | 'wiki'
  | 'codegraph'

/** Git diff 在主区域的展示参数（由侧栏「版本」标签点击文件时下发） */
export interface DiffSpec {
  cwd: string
  relPath: string
  mode: 'worktree' | 'staged'
}

/** 插件发布分屏的格子：网页上方嵌一个插件自己的面板（如发布台的复制 / 标记头条）。
 *  key 是分屏内的身份（平台 id），openedAt 是放进分屏的时刻（替换规则用，见 store/canvas/splitLayout.ts）。 */
export interface WebCompanion { pluginId: string; panelId: string; props: Record<string, unknown>; key: string; openedAt: number }

/** 侧面板界面状态：关掉的页签、当前页签（插件 id 或 'plan'）、是否收起成窄轨、移到画布的插件 */
export interface DockState { closed: string[]; active?: string; collapsed?: boolean; moved: string[] }

export type PaneState =
  | import('./features/projectBot/orderPane').ProjectBotPane
  | { kind: 'terminal'; ptyId: string }
  | { kind: 'code'; filePath: string | null; diff?: DiffSpec }
  | { kind: 'image'; filePath: string | null }
  | { kind: 'history'; cwd: string }
  | { kind: 'chat'; cwd: string }
  /** AI 对话面板。
   *  · sessionId 是 **Eas-Term 内部**的会话号（ac-N），指向主进程里那个活着的 session。
   *    进程一退就无效，**不落盘**。
   *  · resumeId 是 **CLI 自己**的会话 id（Claude 的 session_id / Codex 的 thread id），
   *    两个 adapter 都能拿它续上下文（`--resume` / `exec resume`）。它本来就是为跨重启
   *    设计的，**要落盘** —— 不存的话重开这个节点，模型就完全不记得之前聊过什么。 */
  | {
      kind: 'agent'
      cwd: string
      sessionId?: string
      resumeId?: string
      /** 这个 resumeId 是**哪个 harness 签发的**（`CliInfo.id`）。
       *  一个 resumeId 只有签发它的那个 harness 认得 —— 重挂载时靠它决定归属，
       *  而不是拿 `lastUsed` 去猜（2026-09-04 事故：Claude 的对话被猜成 omp，
       *  id 递过去 "session not found"，对话永久报废）。
       *  老数据没有它 → `resumeOwnerOf` 查磁盘补上。 */
      resumeCli?: string
      /**
       * 这个会话是谁开的。缺省 = 用户自己开的。
       *
       * **它只影响一件事：关掉节点要不要连进程一起杀。**
       *   · 用户自己开的 → 关节点就是「我不要它了」，杀（既有行为，见 killPanePty）
       *   · 团队派生的   → 关节点只是「这块屏幕我不看了」，进程继续跑，
       *     由协作看板负责停它
       *
       * 不区分的话，你想看一眼某个 agent 然后关掉窗口，就把它干掉了。
       * 反过来，标了 team 却没有面板能停它，就是制造孤儿 —— 所以这个字段
       * 必须和协作看板的「停」按钮一起上线，不能单独放开。
       */
      /** Desktop user opened this fresh chat. UI-only, never persisted or passed to a CLI. */
      manualRoleChoice?: true
      /** Trusted origin of a restored node; never a reason to reopen the blank-chat picker. */
      restoredPersonalRole?: true
      owner?: 'team' | 'schedule' | 'assistant'
      /** 个人助理对话是否无痕（只有 owner:'assistant' 才有）：没有记忆工具、不带记忆索引 */
      assistantIncognito?: boolean
      /** 这段助理对话的存档名（asst-…，只有 owner:'assistant' 才有）：每段一个，「新对话」换一个新的（features/assistant/assistantConv.ts） */
      assistantChatKey?: string
      /** 侧栏点「历史会话」新开的对话：把这份存档名当作自己的历史键（只对没有画布节点的分屏对话生效，AgentChatView 的 histKey），
       *  于是挂载时按普通的「读回存档」路径恢复，发新消息继续写进同一份存档。 */
      historyKey?: string
      /** 团队里的角色名（researcher / cross-checker …）。**只有 owner:'team' 才有。**
       *  存在这里而不是只写进首条消息：面板要按角色列出「谁在干什么」，
       *  而首条消息发完就沉进对话流里了，面板捞不出来。 */
      role?: string
      /** 团队成员属于哪一批、谁派的（发起会话的 agentSessionId）。**只有 owner:'team' 才有**，
       *  只是送到 agentChat:start 的自报值 —— 主进程会重新清洗、算 depth，面板读主进程那份。
       *  不落盘（agentPanePersist 白名单里没有，别加）：团队窗格本来就不随画布恢复。 */
      teamBatchId?: string
      teamParentId?: string
      /** 派给这个成员的活（目标、任务、验收标准）。主进程起会话时据此在消息账本里记一条 assign（P2 T20），
       *  之后成员的接单 / 交付才有状态可走。同 teamBatchId：只送给 agentChat:start，不落盘 */
      teamAssign?: { goal: string; task: string; accept?: string }
      /** 定时任务的一次运行 id（owner:'schedule' 才有）。主进程凭它把会话事件交给调度引擎，渲染层凭它在运行结束时收掉这个后台标签页。 */
      scheduleRunId?: string
      /** 定时运行的能力边界 / 模型 / 档位：**由主进程在 `schedule:fire` 里给定**，AgentChatView 起会话时原样带过去，渲染层不许改。 */
      bounds?: import('./../../shared/roleBinding').RoleBounds
      model?: string
      effort?: string
      /**
       * 挂载后自动发出去的首条消息（派活用）。
       *
       * 为什么走 pane 而不是从外面直接调 agentChat.start：**会话的驱动者只能有一个**。
       * AgentChatView 自己管着 phase / sessionId / 事件订阅，外部另起一个会话它不知道，
       * 界面会停在空态而底下已经在烧 token。这里只是「预填一条消息并自动按下发送」。
       *
       * **发出去之后必须清掉**（clearInitialMessage），否则组件重新挂载会再发一遍。
       */
      initialMessage?: string
      /**
       * 用户亲手点按钮建的这个面板（空 Frame 的三颗按钮、分屏空态的同一组按钮；P2c-1 任务 16，`agentChat/setupAutoOpen.ts`）：
       * 点的那家没配好时 AgentChatView 直接弹它的配置。形状照抄 initialMessage：建面板时写进来、AgentChatView 挂载时读一次就清
       * （clearAgentHandPicked）。**不落盘**（agentPanePersist.ts 的白名单里没有它，画布恢复也不带）：重启后不再算「亲手选」。
       */
      handPicked?: true
      /**
       * 首条消息**预填**（只填进输入框，不发送；不持久化）。徽标菜单「合并到主干」用：
       * 起一个集成工程师会话，把「把 <分支> 合进主干…」摆在输入框里，用户看一眼、改一改再按发送。
       *
       * 和 initialMessage 的差别只有「按不按发送」；同样走 pane、由 AgentChatView 读取，
       * 填进去之后**必须清掉**（clearAgentDraft），否则组件重挂载会把用户改过的输入框覆盖回去。
       * agentPanePersist.ts 的 persistAgentPane 对 agent pane 是显式白名单，这个字段不在里面 —— 别加。
       */
      draft?: string
      /**
       * 用哪个 CLI 起这个会话。缺省 = 让 AgentChatView 自己挑第一个可用的（既有行为）。
       *
       * **为插件而加**：插件属于哪个 CLI 是确定的（GitHub 是 Codex 的、
       * claude-mem 是 Claude 的），从「插件」选项卡开出来的会话必须用对家伙，
       * 否则那个插件的工具在会话里根本不存在 —— 又是一次「说你能做、工具却不在」。
       * 形状照抄 initialMessage：写进 pane、由组件读取，不从外面直接驱动会话。
       *
       * **类型是 string 不是字面量联合**：CLI 清单本来就是 listClis() 运行时给的，
       * 写死两个名字等于把「第三个 CLI」挡在类型层外面（omp 就是第三个）。
       * 校验放在读的那一侧 —— AgentChatView 拿它去 `usable.find(c => c.id === pinnedCli)`，
       * 找不到就退回默认选择，不会因为一个不认识的名字硬失败。
       *
       * **它会落盘**（2026-09-03 起，白名单见 store/canvas/agentPanePersist.ts）：
       * 用户点了「Codex」，重启后这个节点还得是 Codex。老存档没有这个字段 → 退回默认挑选。
       */
      cli?: string
      roleId?: string
      /** 新建这次会话那一刻选的场景包 id（`ScenarioPack.id`，场景包选择器 Task 1/3 的那个 id 空间）。
       *
       *  **它会落盘**（2026-11-13 起，终审 Important#1；白名单见 store/canvas/agentPanePersist.ts）
       *  ——跟 `pluginId` 一样是**持续绑定**，不是一次性传参。每次起会话（含恢复）都重新读它、
       *  据它解析出要隐藏的 skill 清单，结果落进 `SessionRecord.hiddenSkillNames` / `hiddenSkillPaths`
       *  （见 shared/agentChat.ts 的 `StartOpts.scenarioPackId` 注释）由 `effectiveOpts` 带过
       *  **进程内** restart；但 App 真退出重启是另一条路——画布从 `canvas.json` 重建 pane，
       *  这个字段当年被故意排除在落盘白名单外，于是重建出的 pane 没有它，下一条消息又变成
       *  「没选包」，范围限定悄悄消失、AI 悄悄拿回全部技能，界面无提示。现在三处同改
       *  （`agentPanePersist.ts` / `canvasSlice.ts` 的 `materializeCanvas` / `tabsSlice.ts` 的
       *  `openAgentPane`）落盘，跟 `pane.pluginIds` 走同一套纪律，见 docs/architecture/13-所有权矩阵.md。 */
      scenarioPackId?: string
      /** 多账号：这个对话用哪个账号（`AiAccount.id`；undefined = 默认账号）。随 canvas.json 落盘；续聊只用原账号（会话文件在账号目录里，D3A） */
      accountId?: string
      /** 这个节点的会话落在哪棵 worktree（相对项目根）与分支。**由 app 在第一次起会话前建**，
       *  之后每次起会话（含恢复）cwd 都指过去。删 worktree 时清掉。 */
      worktree?: { relPath: string; branch: string }
      /** 这条对话接着的插件（按接入顺序）。**只由主进程回传的整份列表写入**（AgentChatView / pluginChatActions，Task 8）；
       *  空态（还没起会话）由渲染层直接写，起会话时随 agentChat:start 带过去。 */
      pluginIds?: string[]
      /** 旧版单个插件字段：写盘时 = pluginIds[0]（旧版本降级至少带第一个），读回被 pluginIds[0] 覆盖；新代码只读 pluginIds */
      pluginId?: string
      /** 侧面板界面状态（spec 7.6 / D4），落盘；改动只经 applyAgentDock（dockReduce） */
      dock?: DockState
    }
  /** 代码可视化：把这个项目的模块依赖与耦合状态画出来。
   *  `root` 是要扫的项目根 —— 存下来，重启后不用再问一次。 */
  | { kind: 'codegraph'; root: string }
  | { kind: 'dict' }
  | { kind: 'wiki' }
  | { kind: 'web'; url: string | null; title?: string; companion?: WebCompanion }

export interface LeafNode {
  type: 'leaf'
  id: string
  pane: PaneState
}

export interface SplitNode {
  type: 'split'
  id: string
  dir: 'row' | 'column'
  ratio: number
  children: [LayoutNode, LayoutNode]
}

export type LayoutNode = LeafNode | SplitNode

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface LeafRect {
  leaf: LeafNode
  rect: Rect
}

export interface DividerRect {
  splitId: string
  dir: 'row' | 'column'
  /** 该 split 占据的整个区域，用于拖拽时换算比例 */
  region: Rect
  /** 分割线位置（区域内偏移后的绝对坐标） */
  pos: Rect
}

const DIVIDER = 0 // 分割线不占布局空间，渲染时用固定像素宽的把手覆盖在边界上

export function computeLayout(
  node: LayoutNode,
  rect: Rect,
  leaves: LeafRect[],
  dividers: DividerRect[]
): void {
  if (node.type === 'leaf') {
    leaves.push({ leaf: node, rect })
    return
  }
  const [a, b] = node.children
  if (node.dir === 'row') {
    const wA = (rect.w - DIVIDER) * node.ratio
    computeLayout(a, { x: rect.x, y: rect.y, w: wA, h: rect.h }, leaves, dividers)
    computeLayout(
      b,
      { x: rect.x + wA + DIVIDER, y: rect.y, w: rect.w - wA - DIVIDER, h: rect.h },
      leaves,
      dividers
    )
    dividers.push({
      splitId: node.id,
      dir: 'row',
      region: rect,
      pos: { x: rect.x + wA, y: rect.y, w: 0, h: rect.h }
    })
  } else {
    const hA = (rect.h - DIVIDER) * node.ratio
    computeLayout(a, { x: rect.x, y: rect.y, w: rect.w, h: hA }, leaves, dividers)
    computeLayout(
      b,
      { x: rect.x, y: rect.y + hA + DIVIDER, w: rect.w, h: rect.h - hA - DIVIDER },
      leaves,
      dividers
    )
    dividers.push({
      splitId: node.id,
      dir: 'column',
      region: rect,
      pos: { x: rect.x, y: rect.y + hA, w: rect.w, h: 0 }
    })
  }
}

export function collectLeaves(node: LayoutNode, out: LeafNode[] = []): LeafNode[] {
  if (node.type === 'leaf') out.push(node)
  else node.children.forEach((c) => collectLeaves(c, out))
  return out
}

/** 用 replacement 替换树中 id 为 targetId 的叶子，返回新树（未找到则原样返回） */
export function replaceLeaf(
  node: LayoutNode,
  targetId: string,
  replacement: LayoutNode
): LayoutNode {
  if (node.type === 'leaf') return node.id === targetId ? replacement : node
  const [a, b] = node.children
  const na = replaceLeaf(a, targetId, replacement)
  const nb = replaceLeaf(b, targetId, replacement)
  if (na === a && nb === b) return node
  return { ...node, children: [na, nb] }
}

/** 删除叶子：其兄弟节点接管父 split 的位置。根叶子被删则返回 null */
export function removeLeaf(node: LayoutNode, targetId: string): LayoutNode | null {
  if (node.type === 'leaf') return node.id === targetId ? null : node
  const [a, b] = node.children
  const na = removeLeaf(a, targetId)
  if (na === null) return b
  const nb = removeLeaf(b, targetId)
  if (nb === null) return na
  if (na === a && nb === b) return node
  return { ...node, children: [na, nb] }
}

export function updateRatio(node: LayoutNode, splitId: string, ratio: number): LayoutNode {
  if (node.type === 'leaf') return node
  if (node.id === splitId) return { ...node, ratio }
  const [a, b] = node.children
  const na = updateRatio(a, splitId, ratio)
  const nb = updateRatio(b, splitId, ratio)
  if (na === a && nb === b) return node
  return { ...node, children: [na, nb] }
}

export function firstLeaf(node: LayoutNode): LeafNode {
  return node.type === 'leaf' ? node : firstLeaf(node.children[0])
}

/** 更新指定叶子的面板内容，返回新树 */
export function updatePane(
  node: LayoutNode,
  leafId: string,
  pane: PaneState
): LayoutNode {
  if (node.type === 'leaf') return node.id === leafId ? { ...node, pane } : node
  const [a, b] = node.children
  const na = updatePane(a, leafId, pane)
  const nb = updatePane(b, leafId, pane)
  if (na === a && nb === b) return node
  return { ...node, children: [na, nb] }
}
