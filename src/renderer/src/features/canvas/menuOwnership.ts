
/** 只要有 closest 就行。**不要求是真的 HTMLElement** —— 测试拿假节点喂进来。 */
export interface ClosestLike {
  closest(selector: string): unknown
}

/** 画布自己的三层。**都不在里面 = 右键落在画布之外**，让给系统菜单。
 *
 *  标记层（.canvas-shape-layer）是另外两层的**兄弟**，不在它俩里面 ——
 *  少了它，右键落在任何一个标记上都会被判成「画布之外」，
 *  图形的编辑/删除整体不可达，标记盖住终端时连「关闭终端」也一起没了。 */
export const CANVAS_LAYERS = ['.canvas-viewport', '.pane-layer', '.canvas-shape-layer'] as const

/** 表单控件：右键要的是复制/粘贴/拼写，不是「新建便签」。
 *  **按标签判**，才不会每冒出一个新输入框就漏一次 —— .term-input 和
 *  便签编辑态只是这条的两个特例。 */
export const FORM_SELECTOR =
  'input, textarea, [contenteditable="true"], [contenteditable=""], .term-input, .cshape.editing'

/**
 * 盖在画布上、自己就是一层的那些浮层。右键穿透到底下弹「关闭终端」是错的。
 *
 * **加新浮层时要往这里加。** 判断标准：它是不是渲染在画布内部、
 * 且自己对右键有别的定义（或者干脆不该有画布菜单）。
 * portal 到 body 的那些（灯箱、设置）不用加 —— CANVAS_LAYERS 那条已经挡住了。
 */
export const OVERLAY_SELECTOR = [
  '.canvas-drawer',
  '.wiki-drawer',
  '.cskill-panel',
  '.canvas-ctxmenu',
  '.cset-box',
  '.ctodo-lightbox',
  // 登录面板：它的「点我去登录」把右键定义成了「复制登录链接」
  '.ac-login',
  // 安装 / 首次设置面板：里面有命令原文和报错输出，右键要的是复制
  '.ac-setup',
  // 团队卡片（features/teamspace/cards）：卡片上的右键归卡片自己（撤回 / 编辑）；层本身 pointer-events:none，空白处直接落到画布
  '.team-card',
  // 对话工作栏住在 .pane-layer 的附属槽里；右键归它自己（目前没有菜单，让给系统）
  '.conversation-shelf'
].join(', ')

/** 模块最大化时，它的内容区不归画布管（.cfile-body / .pane-body）。
 *  只挡内容区，**不挡头部那条 chrome** —— 标题栏、关闭钮、缩放角仍然是画布的东西。 */
export const MAXIMIZED_BODY_SELECTOR = '.cfile-body, .pane-body'

/** 右键该归谁。**这是 stageMenuItems 入口那几条判定的全部。** */
export type MenuOwner =
  /** 落在画布之外 —— 让给系统菜单 */
  | 'outside'
  /** 内层自己认领了（表单 / 浮层 / 最大化模块的内容区）—— 画布不许抢 */
  | 'inner'
  /** 归画布，可以往下算菜单项了 */
  | 'canvas'

/**
 * @param t          右键落点
 * @param maximized  当前有没有模块处于最大化（liveMaximizedNode 的结果转成布尔）
 */
export function menuOwnerOf(t: ClosestLike, maximized: boolean): MenuOwner {
  if (!CANVAS_LAYERS.some((s) => t.closest(s))) return 'outside'
  if (t.closest(FORM_SELECTOR)) return 'inner'
  if (t.closest(OVERLAY_SELECTOR)) return 'inner'
  // 最大化后模块铺满屏幕、画布根本看不见，这时在内容区里弹画布的
  // 「复制 / 删除节点」等于对着一块看不见的东西操作（用户明确报过）。
  // **没最大化时不挡**：那时画布就在眼前，在模块上右键要节点操作不会让人意外。
  if (maximized && t.closest(MAXIMIZED_BODY_SELECTOR)) return 'inner'
  return 'canvas'
}
