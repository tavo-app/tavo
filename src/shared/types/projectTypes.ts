/** 项目状态标签：看板按它分列，画布 Frame 按它染色，分屏右键菜单按它打勾。
 *
 *  **归属在项目，不在画布 Frame。** 早先它是 frame.status，只是个视觉标记；
 *  但分屏里的 tab 和画布的 Frame 是两套结构，没进过画布的项目压根没有 Frame 可打标 ——
 *  状态是项目的属性，不是某个视图里那个框的属性。旧数据启动时迁移过来（见 migrateFrameStatus）。 */
/** 项目落在哪一列。值 = BoardColumn.id。
 *  **不是固定枚举** —— 列是用户自己建的，写死三个值的话新建的列没法用。
 *  空/未设 = 未分类（那是一列虚拟的，不存在于 board.json 里）。 */
export type ProjectStatus = string

/** 看板的一列。全局定义，存在 board.json；项目只记自己在哪一列的 id */
export interface BoardColumn {
  id: string
  name: string
  /** 列头圆点和该列项目在画布上的 Frame 边框色。不设则用主题色 */
  color?: string
}

export interface Project {
  id: string
  name: string
  path: string
  addedAt: number
  /** 未设 = 未分类。「没标状态」和「标了某个状态」是两件事，
   *  不能拿其中一个状态当默认值顶替 */
  status?: ProjectStatus
  /** 属于哪个空间（spaces.json 里的 id）。启动时缺失的会被批量补写成第一个空间 */
  spaceId?: string
  /** 这个项目曾经在哪些路径上。改名时追加旧路径，只用来找改名前的历史会话
   *  （Claude Code 按 cwd 编码存 transcript，改名后老会话留在老编码目录里）。
   *  上限 5 条，超了丢最老的——它不是审计日志。 */
  pastPaths?: string[]
  /** 回归测试命令（合并预检时报给用户，回归由用户自己跑并登记）。空 = 从 package.json 推断 */
  testCmd?: string
  /** 应用替他建的项目（首启 C 期任务 8：起步项目 ~/Eas-Term/projects/starter-project）。
   *  带它的条目只有「realpath 严格等于 path、dev / ino 与下面一致」才算项目根（fsGuard / 本机网页 / 找不到文件夹，见 main/projects/builtinRoot.ts）；
   *  重新定位 / 改目录名后三个字段一起清掉（变成普通项目） */
  builtin?: 'starter'
  /** 登记时目录的 dev / ino（bigint 的十进制字符串） */
  dev?: string
  ino?: string
}

/** projects:ensureStarter 的失败原因（渲染层翻译）。not-started = 不在首启流程里（firstRunFlow 不是 started）；
 *  store-unreadable = 目录建好了、但 projects.json 读不到不许覆盖。界面上的原因句在词典 canvas.starter.fail.*（CanvasStage 的 STARTER_FAIL_KEY） */
export type StarterFail = 'no-permission' | 'disk-full' | 'name-taken' | 'home-readonly' | 'home-redirected'

export type StarterResult = { ok: true; project: Project; created: boolean } | { ok: false; reason: StarterFail | 'not-started' | 'store-unreadable' }

export interface RenameFolderResult {
  ok: boolean
  error?: string
  /** 成功时给回新的完整列表，渲染层直接换掉，不用再拉一次 */
  projects?: Project[]
}

/** projects:relocate 的结果（取消选目录框时整体是 null）。
 *  taken = 选中的文件夹已经是另一个项目（name 是那个项目的显示名）；gone = 项目已不在列表里 */
export type RelocateResult =
  | { ok: true; projects: Project[] }
  | { ok: false; reason: 'taken'; name: string }
  | { ok: false; reason: 'gone' }
