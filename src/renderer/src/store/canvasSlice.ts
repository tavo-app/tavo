import { interceptVectorDismiss, interceptVectorFramesDismiss, relocateVectorDismiss } from '../features/vector/dismissGuard.ts'
import {revealBotNode} from '../features/projectBot/revealBotNode.ts'
import {isBotPane} from '../features/projectBot/orderPane.ts'
import {projectIdOfFrame} from './canvas/frameProjectId.ts'
import { t as tr, getLang } from '../i18n.ts'
import {pendingPaneStarts} from './pendingPaneStarts'
import { canMountHistory, newNodeHistory } from './canvas/historyMount'
import { relinkDockOf } from './canvas/dockOfPersist'
// 画布切片：全局唯一的无限画布场景（单例，不属于任何 tab）。
// viewMode 全局切换分屏 / 画布；canvas 场景与 split 树共享同一批 leaf（见 §04 数据模型）。
// 节点通过 leafId 引用 split 树里的 leaf → 两视图同一个 PaneView 实例 → 终端不断连。
//
// 这个文件现在只剩 action。其余三块：
//   canvas/types.ts    数据形状与切片接口（对外契约）
//   canvas/layout.ts   几何计算（纯函数，不碰 store）
//   canvas/persist.ts  落盘格式与坏存档防御

import type { StateCreator } from 'zustand'
import { teamModeTargetId } from '../features/canvas/teamMode'
import { beginGlide, cancelGlide, canGlideNow, setGlideSink, visualViewport } from '../features/canvas/cameraGlide'
import { noteCanvasMotion } from '../features/canvas/canvasMotion'
import { collectLeaves, updatePane, LeafNode, PaneState } from '../layout'
import { pickActiveTab, uid } from './shared'
import type { AppState } from './types'
import { paneMinimumWidth } from '../paneSizing'
import { agentNodeSize } from './canvas/agentNodeSize'

import type {
  CanvasFrame,
  CanvasNode,
  CanvasScene,
  CanvasShape,
  CanvasSlice,
  CanvasViewport,
  FrameStatus,
  NodeAgent,
  TodoBoard,
  TodoItem,
  ViewMode
} from './canvas/types'
import {
  GAP,
  HEAD,
  NODE_H,
  NODE_W,
  PAD,
  boxOverlap,
  collectDescendants,
  deoverlapFrames,
  makeProjectFrame,
  placeNodeAtPoint,
  placeNodeInFrame,
  reflowFrames,
  reflowSeparate,
  findFreePos,
  findFreePosWorld,
  pushDownOverlaps
} from './canvas/layout'
import { applySplit } from './canvas/applySplit'
import { clampScale, finiteOr, initialScene, sanitizeCanvas, serializeCanvas } from './canvas/persist'
import { DEFAULT_SPACE_ID, inActiveSpace, resolveSpaceId, spaceOfFrame, type ProjectLike, type Space } from '../../../shared/spaces.ts'
import { clampName } from '../../../shared/names.ts'
import { joinSentences } from '../../../shared/i18n/joinSentences.ts'
import { restoredTabTitle } from './canvas/restoredTabTitle.ts'
import { fitScale } from './canvas/fitScale'
import { frameRemovalImpact, removalCounts } from './canvas/frameRemoval'
import { createRerunGate } from './canvas/rerunGate'
import { rebindFrames } from '../features/canvas/frameProjectState'
import { tidyOrder } from './canvas/tidyOrder'
import { nodesToEvict } from './canvas/nodeCap'
import { manualAssetDecision } from './canvas/manualAssetPlacement'
import { gridPlace } from './canvas/tidyGrid'
import {
  TODO_BOARD_DEFAULT_H,
  TODO_BOARD_DEFAULT_W,
  moveTodoItem,
  toggleTodoItemDone as applyToggleTodoItemDone
} from './canvas/todoBoard'
import type { PersistedCanvas } from './canvas/persist'
import { track, trackLocal } from '../features/notify/track'
import { soleFrameIdOfSel } from './canvas/selKey'
import { emptyUndo, pushUndo, stepUndo, stepRedo, snapshotOf, parseSnapshot } from './canvas/undo'
import type { UndoState } from './canvas/undo'
import { markBorn } from './canvas/born'
import { STARTER_CHAT, STARTER_FRAME_W, starterCamera } from './canvas/starterCamera'
import { queueFirstSend } from './pendingFirstSend'
import { saveCanvasNow } from './canvas/canvasSaver'
import type { LandStarterResult, StarterFailReason } from './canvas/types'
import { hasInputFocus, focusInputOf } from './inputFocusTargets.ts'
import { publishPrefs } from '../prefsLive'
import { writeWhenShellReady } from './writeWhenShellReady.ts'
import type { Project, StarterResult } from '../../../shared/types'

// 这些是画布对外的公开接口，调用点一直从 './canvasSlice' 取，拆分后原样转出去

/** 给 reflowSeparate 用：每个 Frame 所在的空间。后台空间的 Frame 不该推开当前空间的 Frame（也不该被改位置） */
export function spaceGroupOf(s: {
  canvas: { frames: CanvasFrame[] }
  projects: ProjectLike[]
  spaces: Space[]
}): (frameId: string) => string {
  return (id) => spaceOfFrame(id, s.canvas.frames, s.projects, s.spaces)
}

export type {
  CanvasFrame,
  CanvasNode,
  CanvasScene,
  CanvasShape,
  CanvasSlice,
  CanvasViewport,
  FrameStatus,
  NodeAgent,
  PersistedCanvas,
  TodoBoard,
  TodoItem,
  ViewMode
}
export { serializeCanvas }


/** Read the actual canvas viewport only when allocating a new chat node. */
function newAgentSize(scale: number): {w:number;h:number} {
  const vp = document.querySelector('.canvas-viewport') as HTMLElement | null
  return agentNodeSize(vp?.clientWidth || window.innerWidth, vp?.clientHeight || window.innerHeight, scale)
}

// materializeCanvas 防重入（避免恢复与进画布同时触发导致重复 spawn）。
// 运行中再被调用 = 记一笔「跑完重来一遍」（rerunGate）：循环用的是开跑时的 frames 快照，
// 中途改绑项目的 Frame 不会被本轮看到，丢掉这次调用就会空白到下次重启
const materializeGate = createRerunGate()

/** 首启落地（landStarter）这次运行里的那一个 Promise：连点「直接使用」、确认与晚到就绪同时触发都拿到它，只建一个 Frame、一个对话 */
let starterLanding: Promise<LandStarterResult> | null = null

/** 首启走完：主进程只在 started 时写 done（prefs:firstRunDone），镜像回渲染层。写不成就算了 —— 下次启动 restartAction 会再补 */
async function markFirstRunDone(): Promise<void> {
  try {
    publishPrefs(await window.api.prefs.firstRunDone())
  } catch (e) {
    console.warn('[landStarter] 写 done 失败', e)
  }
}

/** 同 id 换成新的，没有就追加（起步项目可能早先登记过，ensureStarter 去重后回的是那一条） */
function upsertProject(list: Project[], p: Project): Project[] {
  return list.some((x) => x.id === p.id) ? list.map((x) => (x.id === p.id ? p : x)) : [...list, p]
}

/** 对话的输入框登记了、首启层也放开了 #root 的 inert 才聚焦（落地时面板还盖着，那一刻聚焦会落空）；最多等 3 秒 */
function focusInputWhenReady(leafId: string): void {
  const until = Date.now() + 3000
  const tick = (): void => {
    const rootInert = (document.getElementById('root') as (HTMLElement & { inert?: boolean }) | null)?.inert === true
    if (!rootInert && hasInputFocus(leafId) && focusInputOf(leafId)) return
    if (Date.now() < until) window.setTimeout(tick, 50)
  }
  tick()
}

// 缩放手势结束判定:每次 scale 变都重置,停 160ms 无新缩放 → 把 committedScale 落到当前 scale
let commitScaleTimer: ReturnType<typeof setTimeout> | null = null

/** 画布上选中了东西 → 顺带把「当前项目」切过去，右侧抽屉的项目高亮和文件树才跟得上你的手。
 *
 *  只认「单选一个 Frame」：多选时说不清该跟谁，与其乱跳不如不动。
 *  子 Frame 自己不带 projectId（那是顶层 Frame 的字段），得沿 parentId 往上找。
 *  返回空对象表示「这次不改」——展开进 set 的返回值里刚好是无操作。
 *
 *  ⚠️ **改 activeProjectId 必须同时改 activeTabId。** 正规路径 `setActiveProject`
 *  一直是这么做的（`pickActiveTab`），而这里原来只改前者 —— 于是能造出
 *  「激活的标签属于另一个项目」这种状态，后果不是显示歪一点：
 *    · 空态与 PaneLayer 的判据打架 → 「没有打开的终端」透在跑着的终端底下
 *      （已在 App.tsx 那侧按 PaneLayer 的判据修过症状，428e077）
 *    · ⇧⌘[ / ⇧⌘] 翻标签按 activeProjectId 过滤会得到空数组，整个静默失效
 *      （App.tsx 里为此专门改成「按当前标签所属的项目」取）
 *  这次把根因补上：两处用同一个 pickActiveTab，不变量只有一份。 */
/** 某个 Frame 的内容模块超过上限时，把最早的几个摘掉（nodeCap.ts 定规则，那里有测试）。
 *  **只摘文件预览类**：终端和 AI 对话带着活进程、画布组件是用户摆的工具，一个都不碰。 */
function capContent(frames: CanvasFrame[], frameId: string): CanvasFrame[] {
  const f = frames.find((x) => x.id === frameId)
  if (!f) return frames
  const evict = new Set(nodesToEvict(f.nodes))
  if (!evict.size) return frames
  return frames.map((x) => (x.id === frameId ? { ...x, nodes: x.nodes.filter((n) => !evict.has(n.id)) } : x))
}

function followSel(s: AppState, keys: string[]): { activeProjectId?: string; activeTabId?: string | null } {
  // 「选中的东西在哪个 Frame 里」——选中 Frame 本身、或选中它里面的节点，都算。
  // 判据在 store/canvas/selKey.ts，skill 面板用的是同一份。
  const fid = soleFrameIdOfSel(keys)
  if (!fid) return {}
  let f = s.canvas.frames.find((x) => x.id === fid)
  // 上限 8 层纯粹是防呆：数据坏掉出现环时不至于把界面卡死
  for (let i = 0; f && !f.projectId && f.parentId && i < 8; i++) {
    const pid: string = f.parentId
    f = s.canvas.frames.find((x) => x.id === pid)
  }
  const projectId = f?.projectId
  if (!projectId || projectId === s.activeProjectId) return {}
  return {
    activeProjectId: projectId,
    activeTabId: pickActiveTab(s.tabs, s.activeTabByProject, projectId)
  }
}

export {projectIdOfFrame} from './canvas/frameProjectId.ts'
export const createCanvasSlice: StateCreator<AppState, [], [], CanvasSlice> = (set, get, api) => ({
  // 新默认是画布。**全新用户走的就是这个初值** —— loadCanvas 里 `raw == null` 时
  // 直接 return，根本不进 sanitizeCanvas，所以那边的兜底对没有存档的人不生效。
  viewMode: 'canvas',
  viewModePicked: false,
  canvas: initialScene,
  canvasCommittedScale: 1,

  setViewMode: (mode) => {
    track('view')
    // 亲手切过就记上：之后无论切到哪（包括切回分屏）都以用户的选择为准，
    // 不再套用新默认。这是「亲手选了分屏」与「从没动过」的唯一分水岭。
    set({ viewMode: mode, viewModePicked: true })
    if (mode === 'canvas') {
      // 兜底扫一遍孤儿节点。正常路径（closeLeaf / closeTab / removeProject）都已经就地清了，
      // 这里是防「以后又新增一条关 leaf 的路却忘了清」——那种漏网的表现是画布上一个
      // 点不掉的空白框，而用户要到切进画布才看得见，正好在这儿补上。
      // **必须排在 materializeCanvas 前面**：materialize 只认 leafId 为空的占位节点，
      // 先清掉带死 leafId 的孤儿，不会互相干扰。
      get().pruneOrphanNodes()
      // 首次进画布时，把当前项目的终端 seed 成 Frame（若尚未 seed）
      get().seedCanvas()
      get().rekeyChatStatus()
      // 恢复来的终端占位节点在此重开绑定（幂等，无占位则空转）
      void get().materializeCanvas()
    }
  },

  loadCanvas: async () => {
    // **撤销记录要等这整套流程跑完再开。** 加载存档、materializeCanvas 重建 leaf
    // 都会改 canvas，但那些不是用户的操作 —— 记进去的话，用户按一次撤销就把画布
    // 退回加载前的空场景（最坏的一种「撤销」）。三条出口（读盘失败 / 没有存档 /
    // 正常走完）都得开，所以包一层 finally，不在每条 return 前各写一遍。
    try {
      // 盘上那份是 missing / ok / corrupt（首启 C 期任务 10，计划评审 B2）：canvas:load 把「没有」和「坏了」都回 null，
      // 首启落地要分得清 —— 坏了还落一个 Frame 再存盘，就把坏档盖掉了（0 → 1 个 Frame 不触发备份）。
      // 问不到状态按坏档：宁可不落地，也不冒覆盖的险。只在内存，不落盘
      const disk = await window.api.canvas.state().then((r) => r?.state ?? ('corrupt' as const)).catch(() => 'corrupt' as const)
      set({ canvasDiskState: disk })
      let raw: unknown = null
      try {
        raw = await window.api.canvas.load()
      } catch (e) {
        console.error('[loadCanvas] 读盘失败,保持空场景', e)
        return
      }
      if (raw == null) return
      // 坏档防御:逐项规范化,坏 frame/node 丢弃而非让渲染崩成永久白屏
      const { scene, droppedFrames } = sanitizeCanvas(raw)
      if (droppedFrames > 0) console.warn(`[loadCanvas] 丢弃了 ${droppedFrames} 个损坏的 frame`)
      // committedScale 跟随恢复的 scale,使启动时 pane transform=1(不误缩放)
      set(() => ({
        canvas: {
          viewport: scene.viewport,
          frames: scene.frames,
          shapes: scene.shapes,
          freeNodes: scene.freeNodes,
          todos: scene.todos,
          activeSpaceId: scene.activeSpaceId ?? DEFAULT_SPACE_ID,
          spaceViewports: scene.spaceViewports ?? {}
        },
        canvasCommittedScale: scene.viewport.scale
      }))
      // 恢复视图。**这里以前是「只 set 非 split」** —— 默认值还是 split 时那样写没问题，
      // 但现在默认是 canvas，再那样写会把「亲手选了分屏」的人也留在 canvas 初值上。
      // 白名单校验已经在 sanitizeCanvas 里做完（三个分支给出的都是合法值），
      // 这里直接采信它算出来的结果。
      set({ viewMode: scene.viewMode, viewModePicked: scene.viewModePicked === true })
      // 空间校正放在 undoReady 之前：首启补 spaceId 不是用户操作，不能进撤销栈
      get().normalizeCanvasSpaces()
      // 启动即静默对齐两个视图：不管现在停在分屏还是画布，都把画布里的终端占位重开成真终端。
      // 分屏与画布共享同一批 leaf，所以画布有几个终端，分屏一开始就有几个——不必等用户切到画布
      // 才「把画布的终端拉到分屏」。await 只等重开完成，不阻塞 UI 渲染。
      await get().materializeCanvas()
  
    } finally {
      set({ undoReady: true })
    }
  },

  materializeCanvas: async () => {
    await materializeGate.run(async () => {
      const frames = get().canvas.frames
      for (const f of frames) {
        try {
          // 项目已被删除的 Frame：跳过重开终端（避免开到 home）
          if (f.projectId && !get().projects.some((p) => p.id === f.projectId)) continue
          // 项目文件夹已知找不到：终端占位先不开（开了也是 pty:create 报缺失，白跑一趟 IPC），
          // 等文件夹回来 / 重新定位后由 refreshMissingProjects / relocateProject 再跑一遍补开。
          // AI 对话不 spawn 进程，照常重建 leaf —— 跳过它会在 Frame 里留一个空白的文件节点壳。
          // 子 Frame 自己不带 projectId，沿 parentId 找顶层的
          const ownerId = projectIdOfFrame(frames, f.id)
          const folderMissing = !!ownerId && get().missingProjectIds.includes(ownerId)
          for (const n of f.nodes) {
            try {
              if (n.leafId || n.component) continue // 已绑定 / 组件 → 跳过
              if (folderMissing && !n.pane) continue // 终端占位 + 文件夹缺失 → 等文件夹回来
              // **agent 节点也要重建 leaf**，不能跟文件节点一样「有 pane 就跳过」：
              // 带 pane 无 leafId 的节点走的是「画布自带的文件预览节点」那条渲染路
              //（CanvasFileNode，只认 code/image/web），agent 落在那儿会渲染成一个空白框。
              // 它得像终端一样有真的 leaf —— 只是建的时候不 spawn pty。
              // 放在 `n.pane` 判断之前，否则永远进不来。
              if (isBotPane(n.pane)) {
                // The Frame's registered project, not the bookmark, defines the read scope.
                if (!ownerId || n.pane.projectId !== ownerId) continue
                const leafId = get().openBotPaneLeaf(n.pane, n.name || tr(`settings.pane.kind.${n.pane.kind}`), true)
                if (leafId) set((st) => ({
                  canvas: { ...st.canvas, frames: st.canvas.frames.map((fr) => fr.id !== f.id ? fr : {
                    ...fr, nodes: fr.nodes.map((nn) => nn.id === n.id ? { ...nn, leafId, pane: undefined } : nn)
                  }) }
                }))
                continue
              }
              const agentPane = n.pane?.kind === 'agent' ? n.pane : undefined
              const isAgent = !!agentPane
              if (n.pane && !isAgent) continue // 文件/图片/网页 → 画布自带节点，不需要 leaf
              const before = new Set(
                get()
                  .tabs.filter((t) => t.projectId === f.projectId)
                  .flatMap((t) => collectLeaves(t.root).map((l) => l.id))
              )
              let terminalLeafId: string | undefined
              if (isAgent)
                // **cwd 和 resumeId 都要带上。**
                // 以前这里只传 projectId：cwd 靠项目路径兜底（节点指向子目录或
                // worktree 时就错了），而 resumeId 直接丢掉 —— 落盘时特意存它
                // （persist 里那句「它就是为跨重启续上下文设计的」），恢复时却不用，
                // 于是重启后每个 AI 节点都是「界面摆着历史、模型一个字都不记得」。
                // 2026-08-20 实测：恢复出来的 agent leaf resumeId 全是 null。
                await get().openAgentPane({
                  ...(agentPane?.restoredPersonalRole ? { restoredPersonalRole: true as const } : {}),
                  projectId: f.projectId,
                  // 收窄一次再取字段：PaneState 是联合类型，terminal 分支没有这两个
                  ...(agentPane?.cwd ? { cwd: agentPane.cwd } : {}),
                  ...(agentPane?.resumeId ? { resumeId: agentPane.resumeId } : {}),
                  ...(agentPane?.resumeCli ? { resumeCli: agentPane.resumeCli } : {}),
                  // **存了就要用。** resumeId 当年就是「特意存了、恢复时却不读」，
                  // 症状是界面摆着历史而模型一个字不记得（2026-08-20 实测）。
                  // cli 漏读的症状同类但更隐蔽：节点看着正常，只是 CLI 换了个人。
                  ...(agentPane?.cli ? { cli: agentPane.cli } : {}),
                  ...(agentPane?.roleId ? { roleId: agentPane.roleId } : {}),
                  // 账号也要带回来：不带的话重启后这个节点悄悄改用默认账号，续聊会找不到会话文件（会话在账号目录里）
                  ...(agentPane?.accountId ? { accountId: agentPane.accountId } : {}),
                  // **worktree 同理**：不带回来的话，重启后这个节点带着 resumeId
                  // 接着聊，但改的是主工作区 —— 徽标消失、隔离静默失效，用户看不出来。
                  ...(agentPane?.worktree ? { worktree: agentPane.worktree } : {}),
                  // **插件与首条消息也要带上**（2026-09-05 正式版事故）：picker 点「对话」是
                  // 先 addFileNode 一个带 pane 的节点、再由这里重建成 leaf —— 这两项不传，
                  // 开出来的就是一个不带插件工具、也不会自动发首条的空对话。
                  // P2：多插件列表（pluginId 由 openAgentPane 按 pluginIds[0] 镜像）+ 侧面板界面状态——三处同改，缺一处就是「重启后插件悄悄没了」
                  ...(agentPane?.pluginIds?.length ? { pluginIds: agentPane.pluginIds } : {}),
                  ...(agentPane?.dock ? { dock: agentPane.dock } : {}),
                  // 场景包范围限定也要带回来（终审 Important#1）：不带的话，重启后这个节点带着
                  // resumeId 接着聊，但下一条消息起会话时又变成「没选包」，范围限定悄悄消失、
                  // AI 悄悄拿回全部技能，界面上没有任何提示——同 pluginIds/worktree 一个理由。
                  ...(agentPane?.scenarioPackId ? { scenarioPackId: agentPane.scenarioPackId } : {}),
                  ...(agentPane?.initialMessage ? { initialMessage: agentPane.initialMessage } : {})
                })
              else terminalLeafId = await get().openTerminal({ projectId: f.projectId, sourceFrameId: f.id, quietMissing: true })
              if (!isAgent && !terminalLeafId) continue
              const newLeaf = get()
                .tabs.filter((t) => t.projectId === f.projectId)
                .flatMap((t) => collectLeaves(t.root))
                .find((l) => terminalLeafId ? l.id === terminalLeafId : !before.has(l.id))
              if (!newLeaf) continue
              set((s) => ({
                canvas: {
                  ...s.canvas,
                  // 同一处把「移到画布」时认这个对话节点的插件面板节点换回 dockOf = 新 leafId（落盘存的是对话节点 id，
                  // leafId 每次重启都是新的；dockOfPersist.ts）。不换的话重启后收回按钮消失、点徽标会多出一份面板
                  frames: relinkDockOf(
                    s.canvas.frames.map((fr) =>
                    fr.id === f.id
                      ? {
                          ...fr,
                          nodes: fr.nodes.map((nn) =>
                            nn.id === n.id
                              ? // **leafId 回填的同时要把 pane 清掉。**
                                { ...nn, leafId: newLeaf.id, pane: undefined }
                              : nn
                          )
                        }
                      : fr
                    ),
                    n.id,
                    newLeaf.id
                  )
                }
              }))
              // **标题也要带回来。** 以前这里只回填 leafId：重启后分屏标签页回到项目名，
              // 画布里起的名字在分屏里看不到，两个视图对同一个对话显示两个名字（2026-10-11 真机复现）。
              // 节点名是唯一来源——renameNode 里有同一段「节点 → 标签页」的同步。
              // **单独一个 set**：和 leafId 回填解耦（标题这段万一抛异常，leafId 不能跟着丢，
              // 否则下次 setViewMode('canvas') 会再开一个重复的终端）；名字取**当前**的，
              // 不取循环开头的 n.name——它是 await open*() 之前的快照，等待期间节点可能被 MCP / 插件改了名。
              set((s) => {
                const cur = s.canvas.frames.flatMap((fr) => fr.nodes).find((x) => x.id === n.id)
                const restoredTitle = restoredTabTitle(cur?.name)
                if (!restoredTitle) return {}
                return {
                  tabs: s.tabs.map((t) =>
                    collectLeaves(t.root).some((l) => l.id === newLeaf.id) ? { ...t, title: restoredTitle, customTitle: true } : t
                  )
                }
              })
            } catch (e) {
              // 单个节点重开失败不中断整轮恢复（否则一个坏节点连带掐掉后续 + 保存订阅）
              console.error('[materializeCanvas] 节点重开失败,跳过', e)
            }
          }
        } catch (e) {
          console.error('[materializeCanvas] frame 恢复失败,跳过', e)
        }
      }
    })
  },

  flashNodeId: null,
  openSplit: (req) => {
    const r = applySplit(get().canvas.frames, req, Date.now(), uid, { HEAD, PAD, GAP })
    if (!r) return null
    set((s) => ({ canvas: { ...s.canvas, frames: reflowSeparate(r.frames, spaceGroupOf(s)) } }))
    trackLocal('canvas')
    const f = get().canvas.frames.find((x) => x.id === r.result.frameId)
    if (f) {
      const vp = document.querySelector('.canvas-viewport') as HTMLElement | null
      const vw = vp?.clientWidth ?? window.innerWidth, vh = vp?.clientHeight ?? window.innerHeight
      // 对准整个分屏 Frame 并铺满可视区（留 4% 边），可放大到 1 倍为止
      const scale = Math.min(1, (vw * 0.96) / f.w, (vh * 0.96) / f.h)
      get().setViewport({ x: vw / 2 - (f.x + f.w / 2) * scale, y: vh / 2 - (f.y + f.h / 2) * scale, scale }, { glide: true })
    }
    return r.result
  },
  flashNode: (nodeId) => {
    set({ flashNodeId: nodeId })
    setTimeout(() => { if (get().flashNodeId === nodeId) set({ flashNodeId: null }) }, 1000)
  },

  setViewport: (vp, opts) => {
    // 镜头滑行（默认开，见 features/canvas/cameraGlide.ts）：
    // 起点取「眼睛此刻看到的镜头」（上一段滑行没走完就从半路接着滑），
    // 不论滑不滑，旧动画都先撤掉 —— store 马上要写新值，旧动画的关键帧已经不对了。
    const st0 = get()
    const glideFrom =
      opts?.glide && st0.viewMode === 'canvas' && !st0.maximizedNode && canGlideNow()
        ? visualViewport(st0.canvas.viewport)
        : null
    cancelGlide()
    // 镜头要动 → 画布进入「移动中」冻结（features/canvas/canvasMotion.ts），停 200ms 自动解冻。
    // **在 set 之前挂**：面板层的排版镜头订阅（usePaneLayoutVp）在 set 里同步跑，晚挂的话每个手势第一帧都按「没在动」整层重排
    const before = st0.canvas.viewport
    if (st0.viewMode === 'canvas' && ((vp.x !== undefined && vp.x !== before.x) || (vp.y !== undefined && vp.y !== before.y) || (vp.scale !== undefined && vp.scale !== before.scale))) noteCanvasMotion()
    set((s) => {
      const cur = s.canvas.viewport
      const next = { ...cur, ...vp }
      // 兜死 NaN/0/超界:scale=0 会让终端 placement 变 NaN 整屏消失、拖拽 dx/scale=Infinity 腐化存档
      return {
        canvas: {
          ...s.canvas,
          viewport: { x: finiteOr(next.x, cur.x), y: finiteOr(next.y, cur.y), scale: clampScale(next.scale) }
        }
      }
    })
    // 缩放手势:scale 变了 → 进入「transform 预览」(committedScale 不动,终端保持字号靠 pane transform 实时缩放),
    // 手势停 160ms 后把 committedScale 落到当前 scale——此刻终端才真正落字号+fit,鼠标坐标恢复精准。
    // 纯平移(只改 x/y)不触发。避免连续缩放每帧重建 GPU canvas(P2 白屏根因),又保留实时跟随。
    if (vp.scale !== undefined && get().canvas.viewport.scale !== get().canvasCommittedScale) {
      if (commitScaleTimer) clearTimeout(commitScaleTimer)
      commitScaleTimer = setTimeout(() => {
        set((s) => ({ canvasCommittedScale: s.canvas.viewport.scale }))
      }, 160)
    }
    if (glideFrom) {
      setGlideSink((v) => get().setViewport(v))
      beginGlide(glideFrom, get().canvas.viewport)
    }
  },

  seedCanvas: () => {
    const s = get()
    const projectId = s.activeProjectId
    if (s.canvas.frames.some((f) => f.projectId === projectId)) return
    const leaves = s.tabs.filter((t) => t.projectId === projectId).flatMap((t) => collectLeaves(t.root))
    if (!leaves.length) return
    const project = s.projects.find((p) => p.id === projectId)
    const frame = makeProjectFrame(leaves, project?.name ?? tr('misc.canvas.unnamed'), projectId ?? null, 80, 80)
    set((st) => ({ canvas: { ...st.canvas, frames: [...st.canvas.frames, frame] } }))
  },

  addProjectFrame: async (projectId, x, y) => {
    if (get().canvas.frames.some((f) => f.projectId === projectId)) return
    // 这个项目已经开着的面板，铺进新 Frame —— **不动用户正在干的活**。
    const leaves = get()
      .tabs.filter((t) => t.projectId === projectId)
      .flatMap((t) => collectLeaves(t.root))

    const project = get().projects.find((p) => p.id === projectId)
    const frame = makeProjectFrame(leaves, project?.name ?? tr('misc.canvas.unnamed'), projectId ?? null, x, y)
    // 出生动画（store/canvas/born.ts）：Frame 自己 ＋ 铺进来的终端 / 对话节点 ——
    // 后者由 PaneLayer 浮在画布上、不是 Frame 的 DOM 子孙，不单独登记的话 Frame 淡入时它们已经杵在那儿
    markBorn([frame.id, ...frame.nodes.map((n) => n.id)])
    set((st) => ({ canvas: { ...st.canvas, frames: [...st.canvas.frames, frame] } }))
  },

  canvasDiskState: 'missing',

  // ── 首启落到起步项目（首启 C 期任务 10；设计稿 4.4；护栏 03b「首启落地」）───────────────
  // 顺序即规范，改之前先读 03b：
  //   ① 一次运行只落一次（再调回同一个 Promise）② 等 loadCanvas 跑完（undoReady）；画布存档读坏 → 不 set、不存盘
  //      （500ms 防抖存盘也因此不会被触发），只写 done ②b 首启 v2 带了所选方式就切过去（排在坏档判定之后：切到画布会 seed / materialize 改 canvas）
  //   ③ 主进程建 / 登记起步目录（带当前空间）；失败 → 原因进 starterFail、写 done
  //   ④ 项目并进 store ⑤ 记下撤销栈 ⑥ 复用 addProjectFrame / addAgentNode（markBorn、空间归属、reflowSeparate 都在它们里面）
  //   ⑥b 对话建好、带了第一句 → 登记一次性首句（pendingFirstSend），对话就绪时按回车那一个发送函数发出去
  //   ⑦ 最后一次 set 把撤销栈换成落地前那份的拷贝：换引用 → 撤销订阅只更新快照，于是这一下撤不掉
  //   ⑧ 取景（只动 viewport，不进撤销栈）⑨ 经保存屏障存盘；没存上只提示一句，Frame 不撤 ⑩ 写 done ⑪ 焦点进输入框。
  // 不替用户选 CLI：chat 只在判定 / A 屏已经选定那一家时来（不用 pickDefaultCli）。
  landStarter: (how) => {
    if (starterLanding) return starterLanding
    starterLanding = (async (): Promise<LandStarterResult> => {
      const untilUndoReady = (): Promise<void> =>
        new Promise((resolve) => {
          if (get().undoReady) return resolve()
          const off = api.subscribe((s) => {
            if (!s.undoReady) return
            off()
            resolve()
          })
        })
      await untilUndoReady()
      if (get().canvasDiskState === 'corrupt') {
        console.warn('[landStarter] 画布存档读坏了：不落地、不存盘，坏档原样留着')
        await markFirstRunDone()
        return { ok: false, reason: 'canvas-corrupt' }
      }
      // 首启 v2：他选的方式（分屏 / 画布）。没选（确认前跳过、旧流程）不切，保持现状默认
      if (how.view) get().setViewMode(how.view)
      let r: StarterResult | { ok: false; reason: 'unknown' }
      try {
        r = await window.api.projects.ensureStarter(get().canvas.activeSpaceId)
      } catch (e) {
        console.error('[landStarter] ensureStarter 失败', e)
        r = { ok: false, reason: 'unknown' }
      }
      if (!r.ok) {
        // not-started（不该出现）/ IPC 本身抛错：也给一句通用原因，不让空画布一声不吭（任务 10 复核 m3）
        const said: StarterFailReason = r.reason === 'not-started' || r.reason === 'unknown' ? 'generic' : r.reason
        get().setStarterFail(said)
        await markFirstRunDone()
        return { ok: false, reason: r.reason }
      }
      const project = r.project
      set((s) => ({
        projects: upsertProject(s.projects, project),
        activeProjectId: project.id,
        activeTabId: pickActiveTab(s.tabs, s.activeTabByProject, project.id)
      }))
      get().setStarterFail(null)
      const undoBefore = get().canvasUndo
      const topFrame = () => get().canvas.frames.find((f) => f.projectId === project.id && !f.parentId)
      const el = document.querySelector('.canvas-viewport') as HTMLElement | null
      const view = { w: el?.clientWidth || window.innerWidth, h: el?.clientHeight || window.innerHeight }
      if (!topFrame()) {
        const vp = get().canvas.viewport
        await get().addProjectFrame(project.id, (view.w / 2 - vp.x) / vp.scale - 60, (view.h / 2 - vp.y) / vp.scale - 17)
      }
      // 起步 Frame 自带宽度下限（STARTER_FRAME_W，= 装下 560 对话的宽）：英文标题不被截成「Starter proj…」，点三颗按钮之后宽度也不跳（任务 10 复核 m6）。
      // 在还原撤销栈之前，这一下同样撤不掉
      const born = topFrame()
      if (born && born.minW !== STARTER_FRAME_W) {
        set((s) => ({ canvas: { ...s.canvas, frames: reflowFrames(s.canvas.frames.map((f) => (f.id === born.id ? { ...f, minW: STARTER_FRAME_W } : f))) } }))
      }
      const frame = topFrame()
      let leafId: string | undefined
      if (frame && how.k === 'chat') leafId = await get().addAgentNode(frame.id, { cli: how.cli, manualRoleChoice: true, nodeSize: { ...STARTER_CHAT } })
      if (leafId && how.k === 'chat' && how.firstText) queueFirstSend(leafId, how.firstText, how.choice)
      set({ canvasUndo: { ...undoBefore } })
      if (leafId) {
        const f = topFrame()
        const n = f?.nodes.find((x) => x.leafId === leafId)
        if (f && n) get().setViewport(starterCamera({ x: f.x + n.x, y: f.y + n.y, w: n.w, h: n.h }, view, get().canvas.viewport.scale))
      } else {
        // 空 Frame：左上角落在视口中心（同双击），矮窗口里三颗按钮会掉到底栏后面 —— 把整块 Frame 居中（装不下才缩小）
        const f = topFrame()
        if (f) {
          const s = fitScale({ w: f.w, h: f.h }, view, get().canvas.viewport.scale)
          get().setViewport({ x: view.w / 2 - (f.x + f.w / 2) * s, y: view.h / 2 - (f.y + f.h / 2) * s, scale: s })
        }
      }
      const saved = await saveCanvasNow({ waitMs: 5000 })
      if (!saved) get().showSpaceToast({ text: tr('canvas.starter.saveFailed'), actions: [] })
      await markFirstRunDone()
      if (leafId) focusInputWhenReady(leafId)
      return saved ? { ok: true } : { ok: false, reason: 'save-failed' }
    })()
    return starterLanding
  },

  moveFrame: (id, x, y) =>
    set((s) => {
      const target = s.canvas.frames.find((f) => f.id === id)
      if (!target) return s
      const dx = x - target.x
      const dy = y - target.y
      const desc = collectDescendants(s.canvas.frames, id) // 拖父带子：后代同步位移
      const moved = s.canvas.frames.map((f) =>
        f.id === id ? { ...f, x, y } : desc.has(f.id) ? { ...f, x: f.x + dx, y: f.y + dy } : f
      )
      // 移动的若是子 Frame，其父需重新裹住 → 全场景 reflow
      return { canvas: { ...s.canvas, frames: reflowFrames(moved) } }
    }),

  // 帧尺寸由 reflowFrames 依内容自动裹紧（Req G），无手动 resize；保留方法只作兜底 reflow
  resizeFrame: (id) =>
    set((s) => {
      if (!s.canvas.frames.some((f) => f.id === id)) return s
      return { canvas: { ...s.canvas, frames: reflowFrames(s.canvas.frames) } }
    }),

  toggleCollapse: (id) =>
    set((s) => ({
      canvas: {
        ...s.canvas,
        frames: s.canvas.frames.map((f) => (f.id === id ? { ...f, collapsed: !f.collapsed } : f))
      }
    })),

  moveNode: (frameId, nodeId, x, y) =>
    set((s) => {
      const frames = s.canvas.frames.map((f) =>
        f.id === frameId
          ? {
              ...f,
              // 钳制左/上边界，避免模块跑到 Frame 头部或左侧外；右/下由 reflow 自动裹住
              nodes: f.nodes.map((n) =>
                n.id === nodeId ? { ...n, x: Math.max(PAD, x), y: Math.max(HEAD + PAD, y) } : n
              )
            }
          : f
      )
      return { canvas: { ...s.canvas, frames: reflowFrames(frames) } }
    }),

  resizeNode: (frameId, nodeId, w, h) =>
    set((s) => {
      const kinds = new Map(s.tabs.flatMap(t => collectLeaves(t.root).map(l => [l.id, l.pane.kind] as const)))
      const frames = s.canvas.frames.map((f) =>
        f.id === frameId
          ? {
              ...f,
              nodes: f.nodes.map((n) =>
                n.id === nodeId ? { ...n, w: Math.max(paneMinimumWidth(n.leafId ? kinds.get(n.leafId) : n.pane?.kind), w), h: Math.max(80, h) } : n
              )
            }
          : f
      )
      // 放大模块撑大所属 Frame 后，顶层 Frame 之间去重叠（把被压的邻居往下让），防相互遮挡
      return { canvas: { ...s.canvas, frames: reflowSeparate(frames, spaceGroupOf(s)) } }
    }),

  settleResize: (frameId, nodeId) =>
    set((s) => {
      const f0 = s.canvas.frames.find((f) => f.id === frameId)
      if (!f0) return s
      const next = pushDownOverlaps(f0, nodeId)
      if (next === f0) return s // 没压住谁，别白白触发一次重排
      const frames = s.canvas.frames.map((f) => (f.id === frameId ? next : f))
      // 推开之后 Frame 会变高，所以要再收紧一次并让顶层 Frame 之间去重叠
      return { canvas: { ...s.canvas, frames: reflowSeparate(frames, spaceGroupOf(s)) } }
    }),

  settleNode: (frameId, nodeId) =>
    set((s) => {
      const f0 = s.canvas.frames.find((f) => f.id === frameId)
      const node = f0?.nodes.find((n) => n.id === nodeId)
      if (!f0 || !node) return s
      const others = f0.nodes.filter((n) => n.id !== nodeId).map((n) => ({ x: n.x, y: n.y, w: n.w, h: n.h }))
      // 不重叠则不动（保留用户手放的位置）
      if (!others.some((o) => boxOverlap({ x: node.x, y: node.y, w: node.w, h: node.h }, o))) return s
      const { x, y } = findFreePos(others, node.w, node.h, node.x, node.y)
      const frames = s.canvas.frames.map((f) =>
        f.id === frameId ? { ...f, nodes: f.nodes.map((n) => (n.id === nodeId ? { ...n, x, y } : n)) } : f
      )
      return { canvas: { ...s.canvas, frames: reflowFrames(frames) } }
    }),

  moveNodeToFrame: (fromFrameId, nodeId, toFrameId) =>
    set((s) => {
      if (fromFrameId === toFrameId) return s
      const fromF = s.canvas.frames.find((f) => f.id === fromFrameId)
      const node = fromF?.nodes.find((n) => n.id === nodeId)
      if (!fromF || !node || !s.canvas.frames.some(f=>f.id===toFrameId)) return s
      // A moved vector workspace never migrates its project-owned files implicitly.
      if(node.component?.type==='vector-poc'&&projectIdOfFrame(s.canvas.frames,fromFrameId)!==projectIdOfFrame(s.canvas.frames,toFrameId))return s
      const pane = node.pane ?? (node.leafId ? s.tabs.flatMap((t) => collectLeaves(t.root)).find((l) => l.id === node.leafId)?.pane : undefined)
      if (isBotPane(pane) && projectIdOfFrame(s.canvas.frames, toFrameId) !== pane.projectId) return s
      // 先从原 Frame 摘除，再堆叠进目标 Frame（保留节点 id 与内容），最后全场景 reflow
      let frames = s.canvas.frames.map((f) =>
        f.id === fromFrameId ? { ...f, nodes: f.nodes.filter((n) => n.id !== nodeId) } : f
      )
      frames = frames.map((f) =>
        f.id === toFrameId ? placeNodeInFrame(f, { ...node }, frames) : f
      )
      const placed=reflowFrames(frames)
      if(node.component?.type==='vector-poc')relocateVectorDismiss(nodeId,toFrameId)
      return { canvas: { ...s.canvas, frames: placed } }
    }),

  setNodeAgentSession: (frameId, nodeId, sessionId) =>
    set((s) => ({
      canvas: {
        ...s.canvas,
        frames: s.canvas.frames.map((f) =>
          f.id !== frameId
            ? f
            : {
                ...f,
                nodes: f.nodes.map((n) =>
                  // **只认自带 pane 的 agent 节点**：引用 leaf 的那些会话 id 在 leaf 上
                  //（走 setAgentSessionId），在这儿写会造出两个都说了算的地方
                  n.id === nodeId && n.pane?.kind === 'agent'
                    ? { ...n, pane: { ...n.pane, sessionId } }
                    : n
                )
              }
        )
      }
    })),

  addFileNode: (frameId, pane, x, y, opts) => {
    const id = uid('cnode')
    if (!opts?.manualHandoff) markBorn(id)
    set((s) => {
      if (opts?.manualHandoff) {
        const target = s.canvas.frames.find(f => f.id === frameId)
        if (!target || manualAssetDecision(target.nodes, pane).kind !== 'create') return s
      }
      if (s.canvas.frames.some(f=>f.id===frameId)) trackLocal('canvas')
      const w = pane.kind === 'image' ? 260 : pane.kind === 'web' ? 320 : 300
      const h = pane.kind === 'web' ? 260 : pane.kind === 'image' ? 200 : 220
      // 插到离松手鼠标点最近的空位（x,y 已是相对 Frame 的落点），避开已有模块重叠
      const node: CanvasNode = { id, pane, x, y, w, h }
      if (opts?.readOnly) node.readOnly = true
      if (opts?.writeVia) node.writeVia = opts.writeVia
      const frames = s.canvas.frames.map((f) => (f.id === frameId ? placeNodeAtPoint(f, node, x, y) : f))
      return { canvas: { ...s.canvas, frames: reflowSeparate(capContent(frames, frameId), spaceGroupOf(s)) } }
    })
  },

  togglePinNode: (frameId, nodeId) =>
    set((s) => ({
      canvas: {
        ...s.canvas,
        frames: s.canvas.frames.map((f) =>
          f.id !== frameId
            ? f
            : { ...f, nodes: f.nodes.map((n) => (n.id === nodeId ? { ...n, pinned: !n.pinned } : n)) }
        )
      }
    })),

  addComponentNode: (frameId, type, x, y, w, h, props) => {
    const id = uid('cnode')
    markBorn(id)
    set((s) => {
      if (s.canvas.frames.some(f=>f.id===frameId)) trackLocal('canvas')
      const frames = s.canvas.frames.map((f) =>
        f.id === frameId
          ? placeNodeAtPoint(f, { id, component: props ? { type, props } : { type }, x, y, w, h }, x, y)
          : f
      )
      return { canvas: { ...s.canvas, frames: reflowSeparate(frames, spaceGroupOf(s)) } }
    })
  },

  // 删画布节点。**如果它是个终端节点（带 leafId），连带把那个 leaf 一起关掉。**
  //
  // 为什么必须连带：画布和分屏共享同一批 leaf，只删画布这一半，分屏/看板里那个终端
  // 还活着、shell 还在跑，而画布上已经找不到它了——用户的说法是「画板里删了，
  // 别的模式没关」。反过来的方向在 tabsSlice.closeLeaf 里补（那边负责扫掉画布上的孤儿）。
  //
  // 不再弹额外确认：右键终端节点的「关闭终端」历来就是直接 closeLeaf 不问，
  // 这里保持同一口径。真要加确认应该两处一起加，别只让其中一条路变得更啰嗦。
  removeNode: (frameId, nodeId) => {
    if (interceptVectorDismiss(frameId, nodeId, () => get().removeNode(frameId, nodeId))) return
    // 先取 leafId 再删——删完就查不到了
    const leafId = get()
      .canvas.frames.find((f) => f.id === frameId)
      ?.nodes.find((n) => n.id === nodeId)?.leafId
    set((s) => {
      const frames = s.canvas.frames.map((f) =>
        f.id === frameId ? { ...f, nodes: f.nodes.filter((n) => n.id !== nodeId) } : f
      )
      return {
        canvas: { ...s.canvas, frames: reflowFrames(frames) },
        // 删的正好是最大化的那个 → 顺手清掉，别在状态里留一个指向已删节点的引用。
        // 读取端有 liveMaximizedNode 兜底（悬空也不会出事），但脏状态本身还是要清：
        // canvas_get_state 会把它当 `maximized` 字段报给 AI，留着就是在骗它。
        maximizedNode: s.maximizedNode?.nodeId === nodeId ? null : s.maximizedNode
      }
    })
    if (!leafId) return
    const tab = get().tabs.find((t) => collectLeaves(t.root).some((l) => l.id === leafId))
    // closeLeaf 回头会调 pruneOrphanNodes()，那时这个节点已经删掉了 → 空转，不会来回递归
    if (tab) get().closeLeaf(tab.id, leafId)
  },

  // ── 撤销 ────────────────────────────────────────────────────────────────
  // 栈机制在 store/canvas/undo.ts（纯函数、可单测）；这里只负责「什么时候记」
  // 和「怎么把一份快照放回画布」。记录的触发在 store/index.ts 的 subscribe ——
  // 53 个改 canvas 的 action 一个都不用改，也就一个都漏不掉。
  canvasUndo: emptyUndo(),
  undoReady: false,

  undoCanvas: () => applyUndoStep(set, get, stepUndo),
  redoCanvas: () => applyUndoStep(set, get, stepRedo),

  pruneOrphanNodes: () =>
    set((s) => {
      // 只清「有 leafId、但那个 leaf 已经不在 tabs 树里」的节点。
      //
      // **`leafId` 为空的节点绝对不能碰**：那是存档恢复出来的终端占位，
      // materializeCanvas 还等着给它们重开终端并回填 leafId（见 persist.ts 的说明——
      // leafId 是会话相关的，落盘时一律剥离）。误删这些等于每次重启丢光画布上的终端。
      const live = new Set(s.tabs.flatMap((t) => collectLeaves(t.root).map((l) => l.id)))
      const orphan = (n: CanvasNode): boolean => !!n.leafId && !live.has(n.leafId)
      if (!s.canvas.frames.some((f) => f.nodes.some(orphan))) return {} // 没孤儿就别动，省一次重排和整树重渲染
      const dropped = new Set(
        s.canvas.frames.flatMap((f) => f.nodes.filter(orphan).map((n) => n.id))
      )
      const frames = s.canvas.frames.map((f) => ({ ...f, nodes: f.nodes.filter((n) => !orphan(n)) }))
      return {
        canvas: { ...s.canvas, frames: reflowFrames(frames) },
        maximizedNode:
          s.maximizedNode && dropped.has(s.maximizedNode.nodeId) ? null : s.maximizedNode
      }
    }),

  addShape: (shape, spaceId) =>
    set((s) => ({
      canvas: { ...s.canvas, shapes: [...s.canvas.shapes, { ...shape, id: uid('shape'), spaceId: spaceId ?? s.canvas.activeSpaceId }] }
    })),

  updateShape: (id, patch) =>
    set((s) => ({
      canvas: {
        ...s.canvas,
        shapes: s.canvas.shapes.map((sh) => (sh.id === id ? { ...sh, ...patch } : sh))
      }
    })),

  removeShape: (id) =>
    set((s) => ({
      canvas: { ...s.canvas, shapes: s.canvas.shapes.filter((sh) => sh.id !== id) }
    })),

  /** 清空所有标记（快照后用）。一次性，不做撤销 —— 清空是用户在弹窗里按下的，不是副作用 */
  clearShapes: () => set((s) => ({ canvas: { ...s.canvas, shapes: [] } })),

  // ── 待办清单：自由存在（不属于任何 Frame），世界坐标，一个模块装多条待办。
  // 渲染共享 CanvasShapeLayer 的层级，但数据独立于 shapes（见 canvas/types.ts 的 TodoBoard 注释）
  // ——尤其是 clearShapes 不会碰这里，快照清标记不该连带清掉待办。
  addTodoBoard: (x, y) =>
    set((s) => ({
      canvas: {
        ...s.canvas,
        todos: [
          ...s.canvas.todos,
          { id: uid('todo'), x, y, w: TODO_BOARD_DEFAULT_W, h: TODO_BOARD_DEFAULT_H, items: [], spaceId: s.canvas.activeSpaceId }
        ]
      }
    })),

  moveTodoBoard: (id, x, y) =>
    set((s) => ({
      canvas: { ...s.canvas, todos: s.canvas.todos.map((b) => (b.id === id ? { ...b, x, y } : b)) }
    })),

  removeTodoBoard: (id) =>
    set((s) => ({
      canvas: { ...s.canvas, todos: s.canvas.todos.filter((b) => b.id !== id) }
    })),

  renameTodoBoard: (id, title) =>
    set((s) => ({
      canvas: { ...s.canvas, todos: s.canvas.todos.map((b) => (b.id === id ? { ...b, title: clampName(title) } : b)) }
    })),

  // 插到最前面而不是追加到末尾：点「+」是「现在马上要写一条」的手势，插在最前不用滚动
  // 就能看见刚建的空标题卡片，正好也是它立刻进入标题编辑态的地方。
  addTodoItem: (boardId) => {
    const id = uid('titem')
    set((s) => ({
      canvas: {
        ...s.canvas,
        todos: s.canvas.todos.map((b) =>
          b.id === boardId ? { ...b, items: [{ id, title: '', done: false }, ...b.items] } : b
        )
      }
    }))
    return id
  },

  removeTodoItem: (boardId, itemId) =>
    set((s) => ({
      canvas: {
        ...s.canvas,
        todos: s.canvas.todos.map((b) =>
          b.id === boardId ? { ...b, items: b.items.filter((it) => it.id !== itemId) } : b
        )
      }
    })),

  updateTodoItem: (boardId, itemId, patch) =>
    set((s) => {
      // 只处理 title（名字：归一化 + 100 字素上限，shared/names.ts）；body 是正文，不动
      const p = typeof patch.title === 'string' ? { ...patch, title: clampName(patch.title) } : patch
      return {
        canvas: {
          ...s.canvas,
          todos: s.canvas.todos.map((b) =>
            b.id === boardId
              ? { ...b, items: b.items.map((it) => (it.id === itemId ? { ...it, ...p } : it)) }
              : b
          )
        }
      }
    }),

  toggleTodoItemDone: (boardId, itemId) =>
    set((s) => ({
      canvas: {
        ...s.canvas,
        todos: s.canvas.todos.map((b) =>
          b.id === boardId ? { ...b, items: applyToggleTodoItemDone(b.items, itemId, Date.now()) } : b
        )
      }
    })),

  reorderTodoItem: (boardId, itemId, toIndex) =>
    set((s) => ({
      canvas: {
        ...s.canvas,
        todos: s.canvas.todos.map((b) =>
          b.id === boardId ? { ...b, items: moveTodoItem(b.items, itemId, toIndex) } : b
        )
      }
    })),

  // ── 自由节点：拖知识库文件到画布任意位置生成，不属于任何 Frame，世界坐标。
  // 是 shapes 的直接类比（同样独立于 Frame、同样世界坐标），不是节点系统的第二套实现——
  // 所以这几个 action 都不用碰 reflowFrames/placeNodeAtPoint 那套 Frame 专用几何逻辑。
  addFreeFileNode: (pane, x, y, opts) => {
    const id = uid('cnode')
    const w = pane.kind === 'image' ? 260 : pane.kind === 'web' ? 320 : 300
    const h = pane.kind === 'web' ? 260 : pane.kind === 'image' ? 200 : 220
    // 落点只避开当前空间的自由节点：后台空间的节点在另一张画布上，不该推开新节点
    const others = get()
      .canvas.freeNodes.filter((n) => inActiveSpace(n, get().spaces, get().canvas.activeSpaceId))
      .map((n) => ({ x: n.x, y: n.y, w: n.w, h: n.h }))
    const pos = findFreePosWorld(others, w, h, x, y)
    markBorn(id)
    set((s) => ({
      canvas: {
        ...s.canvas,
        freeNodes: [
          ...s.canvas.freeNodes,
          { id, pane, x: pos.x, y: pos.y, w, h, readOnly: opts?.readOnly, writeVia: opts?.writeVia, spaceId: s.canvas.activeSpaceId }
        ]
      }
    }))
    trackLocal('canvas')
    return id
  },

  moveFreeNode: (nodeId, x, y) =>
    set((s) => ({
      canvas: {
        ...s.canvas,
        freeNodes: s.canvas.freeNodes.map((n) => (n.id === nodeId ? { ...n, x, y } : n))
      }
    })),

  resizeFreeNode: (nodeId, w, h) =>
    set((s) => ({
      canvas: {
        ...s.canvas,
        freeNodes: s.canvas.freeNodes.map((n) =>
          n.id === nodeId ? { ...n, w: Math.max(120, w), h: Math.max(80, h) } : n
        )
      }
    })),

  removeFreeNode: (nodeId) =>
    set((s) => ({
      canvas: { ...s.canvas, freeNodes: s.canvas.freeNodes.filter((n) => n.id !== nodeId) },
      // 同 removeNode：删掉的正是最大化那个就顺手清，别留悬空引用
      maximizedNode: s.maximizedNode?.nodeId === nodeId ? null : s.maximizedNode
    })),

  // 自由节点只会是文件预览（pane），不会有 leafId → 不用像 renameNode 那样同步分屏 tab 标题
  renameFreeNode: (nodeId, name) =>
    set((s) => {
      const trimmed = clampName(name) // 归一化 + 100 字素上限（shared/names.ts）；空 = 恢复自动标题
      return {
        canvas: {
          ...s.canvas,
          freeNodes: s.canvas.freeNodes.map((n) =>
            n.id === nodeId ? { ...n, name: trimmed || undefined } : n
          )
        }
      }
    }),

  settleFreeNode: (nodeId) =>
    set((s) => {
      const node = s.canvas.freeNodes.find((n) => n.id === nodeId)
      if (!node) return s
      // 只和同一空间的自由节点比重叠（节点自己所在的空间，不一定是当前空间）
      const others = s.canvas.freeNodes
        .filter((n) => n.id !== nodeId && inActiveSpace(n, s.spaces, node.spaceId ?? ''))
        .map((n) => ({ x: n.x, y: n.y, w: n.w, h: n.h }))
      if (!others.some((o) => boxOverlap({ x: node.x, y: node.y, w: node.w, h: node.h }, o))) return s
      const { x, y } = findFreePosWorld(others, node.w, node.h, node.x, node.y)
      return {
        canvas: { ...s.canvas, freeNodes: s.canvas.freeNodes.map((n) => (n.id === nodeId ? { ...n, x, y } : n)) }
      }
    }),

  setFreeNodeUrl: (nodeId, url) =>
    set((s) => ({
      canvas: {
        ...s.canvas,
        freeNodes: s.canvas.freeNodes.map((n) =>
          n.id === nodeId && n.pane?.kind === 'web' ? { ...n, pane: { ...n.pane, url } } : n
        )
      }
    })),

  setFreeNodeTitle: (nodeId, title) =>
    set((s) => ({
      canvas: {
        ...s.canvas,
        freeNodes: s.canvas.freeNodes.map((n) =>
          n.id === nodeId && n.pane?.kind === 'web' ? { ...n, pane: { ...n.pane, title } } : n
        )
      }
    })),

  duplicateFreeNode: (nodeId) => {
    const id = uid('cnode')
    markBorn(id)
    set((s) => {
      const n = s.canvas.freeNodes.find((x) => x.id === nodeId)
      if (!n) return s
      return {
        canvas: {
          ...s.canvas,
          freeNodes: [...s.canvas.freeNodes, { ...n, id, x: n.x + 22, y: n.y + 22 }]
        }
      }
    })
  },

  focusFreeNode: (nodeId) => {
    const s = get()
    const n = s.canvas.freeNodes.find((x) => x.id === nodeId)
    if (!n) return
    const sid = resolveSpaceId(n.spaceId, s.spaces)
    // 跨空间：切空间自带 180ms 淡入（sp-fade），换了一张画布就没有「从哪滑过来」，镜头直接到位
    const crossSpace = sid !== get().canvas.activeSpaceId
    if (crossSpace) get().setActiveSpace(sid)
    const vp = document.querySelector('.canvas-viewport') as HTMLElement | null
    const vw = vp?.clientWidth ?? window.innerWidth
    const vh = vp?.clientHeight ?? window.innerHeight
    const scale = get().canvas.viewport.scale
    const cx = n.x + n.w / 2
    const cy = n.y + n.h / 2
    get().setViewport({ x: vw / 2 - cx * scale, y: vh / 2 - cy * scale, scale }, { glide: !crossSpace })
  },

  rebindFrameProject: (frameId, projectId) => {
    set((s) => ({ canvas: { ...s.canvas, frames: rebindFrames(s.canvas.frames, frameId, projectId) } }))
    // materialize 平时只在启动 / 进画布时跑，且会跳过「项目已删」的 Frame；改绑后这些占位节点要现在补开 leaf，
    // 否则空白到下次重启（它有重入防护，只动没有 leafId 的节点）
    void get().materializeCanvas()
  },

  renameFrame: (id, name) =>
    set((s) => ({
      canvas: { ...s.canvas, frames: s.canvas.frames.map((f) => (f.id === id ? { ...f, name: clampName(name) } : f)) }
    })),

  // **状态已经不存在 Frame 上了** —— 它是项目的属性（见 shared/types 的 ProjectStatus）。
  // 这个方法保留是因为画布上的入口（标题栏色点、右键菜单）手里只有 frameId；
  // 它负责把 frameId 翻译成 projectId，真正的写入在 setProjectStatus 那一处。
  // 子 Frame（文件夹）打标 = 给它所属的整个项目打标：一个项目的文件夹
  // 不该有自己独立的进度，看板里也没有「文件夹」这种卡片。
  setFrameStatus: (id, status) => {
    const s = get()
    const pid = projectIdOfFrame(s.canvas.frames, id)
    if (pid) void s.setProjectStatus(pid, status)
  },

  // 协作预算与多 agent 总闸都**写到顶层 Frame 上** —— 子 Frame 是文件夹分组，不该各有一套团队设置
  // （同 setFrameStatus 把 frameId 翻译成 projectId 的道理）。判定统一走 teamModeOf() / teamBudgetOf()。
  setTeamBudget: (id, usd, base) => {
    const target = teamModeTargetId(get().canvas.frames, id)
    if (!target) return
    set((s) => ({
      canvas: {
        ...s.canvas,
        frames: s.canvas.frames.map((f) => (f.id === target ? { ...f, teamBudgetUsd: usd, teamBudgetBase: usd === undefined ? undefined : base ?? 0, teamBudgetAlerted: undefined } : f))
      }
    }))
  },

  toggleTeamMode: (id, on) => {
    const target = teamModeTargetId(get().canvas.frames, id)
    if (!target) return
    set((s) => ({
      canvas: {
        ...s.canvas,
        frames: s.canvas.frames.map((f) =>
          // 关的时候把字段删掉而不是存 false：canvas.json 里少一个恒假的键，
          // 也让「没设过」和「明确关掉」在存档里长得一样（语义上本来就一样）
          f.id === target ? (on ? { ...f, teamMode: true } : { ...f, teamMode: undefined }) : f
        )
      }
    }))
  },

  // 下面这段留给旧结构：canvas.json 里可能还带着 frame.status，
  // 迁移完就清空（见 projectsSlice 的 migrateFrameStatus）
  clearFrameStatusField: () =>
    set((s) => ({
      canvas: {
        ...s.canvas,
        frames: s.canvas.frames.map((f) => (f.status ? { ...f, status: undefined } : f))
      }
    })),

  // 删 Frame：连同所有后代子 Frame 一起删，逐个 closeLeaf 杀掉各自的成员终端
  removeFrame: (id) => {
    const s = get()
    const desc = collectDescendants(s.canvas.frames, id)
    const toRemove = new Set([id, ...desc])
    // Guard the whole subtree before cancelling starts, killing terminals or unmounting guests.
    if (interceptVectorFramesDismiss(toRemove, () => get().removeFrame(id))) return
    for (const frameId of toRemove) pendingPaneStarts.cancel('frame:' + frameId)
    s.canvas.frames
      .filter((f) => toRemove.has(f.id))
      .forEach((frame) =>
        frame.nodes.forEach((n) => {
          if (!n.leafId) return
          const tab = s.tabs.find((t) => collectLeaves(t.root).some((l) => l.id === n.leafId))
          if (tab) s.closeLeaf(tab.id, n.leafId)
        })
      )
    set((st) => ({
      canvas: {
        ...st.canvas,
        frames: reflowFrames(st.canvas.frames.filter((f) => !toRemove.has(f.id)))
      }
    }))
  },

  requestRemoveFrame: async (id) => {
    const s = get()
    const { leafIds } = frameRemovalImpact(s.canvas.frames, id)
    if (!leafIds.length) {
      s.removeFrame(id) // 只有便签 / 文件 / 组件：Cmd+Z 能完整撤回，不打扰
      return
    }
    const leaves = s.tabs.flatMap((t) => collectLeaves(t.root)).filter((l) => leafIds.includes(l.id))
    const { ptyIds, chats } = removalCounts(leaves.map((l) => l.pane))
    if (!ptyIds.length && !chats) {
      s.removeFrame(id) // 只有预览类面板：不打扰
      return
    }
    const busy = ptyIds.length ? await window.api.pty.busyByIds(ptyIds).catch(() => []) : [] // 口径同 requestRemoveProject
    const frame = s.canvas.frames.find((f) => f.id === id)
    const name = frame?.name || s.projects.find((p) => p.id === frame?.projectId)?.name || tr('misc.project.thisProject')
    const parts = [tr('canvas.frame.removeAsk', { name })]
    if (busy.length) parts.push(tr('canvas.frame.removeBusy', { n: busy.length }))
    else if (ptyIds.length) parts.push(tr('canvas.frame.removeClosing', { n: ptyIds.length }))
    if (chats) parts.push(tr('canvas.frame.removeChats', { n: chats }))
    // 只在项目确实还在列表里时才说「项目仍保留」：活终端能被拖进「项目已移除」的 Frame（moveNodeToFrame 对目标没限制）
    if (frame?.projectId && s.projects.some((p) => p.id === frame.projectId)) parts.push(tr('canvas.frame.removeKeepsProject'))
    get().requestConfirm({
      message: joinSentences(parts, getLang()), // 英文句间要空格，不能 join('')（见 docs/i18n/README.md）
      confirmLabel: tr('canvas.frame.removeConfirm'),
      danger: true,
      onConfirm: () => get().removeFrame(id)
    })
  },

  addSubFrame: (parentId, folderPath, name) => {
    const id = uid('frame')
    markBorn(id)
    set((s) => {
      const parent = s.canvas.frames.find((f) => f.id === parentId)
      if (!parent) return s
      // 堆叠到父 Frame 现有内容（节点 + 已有子 Frame）下方，避免与终端等重叠（世界坐标）
      const nodeBottom = parent.nodes.length ? Math.max(...parent.nodes.map((n) => n.y + n.h)) : HEAD
      const childBottom = s.canvas.frames
        .filter((c) => c.parentId === parentId)
        .reduce((m, c) => Math.max(m, c.y - parent.y + (c.collapsed ? HEAD : c.h)), HEAD)
      const offY = Math.max(nodeBottom, childBottom, HEAD) + GAP
      const sub: CanvasFrame = {
        id,
        projectId: parent.projectId,
        name,
        parentId,
        folderPath,
        x: parent.x + PAD,
        y: parent.y + offY,
        w: 320,
        h: 140,
        collapsed: false,
        nodes: []
      }
      return { canvas: { ...s.canvas, frames: reflowFrames([...s.canvas.frames, sub]) } }
    })
  },

  duplicateNode: (frameId, nodeId) => {
    const id = uid('cnode')
    markBorn(id)
    set((s) => {
      const frames = s.canvas.frames.map((f) => {
        if (f.id !== frameId) return f
        const n = f.nodes.find((x) => x.id === nodeId)
        if (!n || n.leafId) return f
        // 发布分屏的格子复制出来是一个普通网页：头条跟着走的话分屏里就有两格同一身份、还会超过 6 格
        const pane = n.pane?.kind === 'web' && n.pane.companion ? { kind: 'web' as const, url: n.pane.url, ...(n.pane.title ? { title: n.pane.title } : {}) } : n.pane
        return { ...f, nodes: [...f.nodes, { ...n, id, x: n.x + 22, y: n.y + 22, ...(pane ? { pane } : {}) }] }
      })
      return { canvas: { ...s.canvas, frames: reflowFrames(frames) } }
    })
  },

  addTerminalNode: async (frameId, roleId, opts) => {
    const frame = get().canvas.frames.find((f) => f.id === frameId)
    if (!frame) return
    const leafId = await get().openTerminal({
      projectId: frame.projectId, sourceFrameId: frameId, background: opts?.background,
      quietMissing: opts?.quietMissing, cwdFallback: opts?.cwdFallback, onMissing: opts?.onMissing,
      // 弹框里「仍在主目录打开」必须重跑整个动作：只重跑 openTerminal 会留下没有画布节点的孤儿终端
      onRetryHome: opts?.onRetryHome ?? (() => { void get().addTerminalNode(frameId, roleId, { ...opts, quietMissing: false, cwdFallback: 'home' }) })
    })
    if (!leafId) return
    const newLeaf = get().tabs.flatMap(t => collectLeaves(t.root)).find(l => l.id === leafId)
    if (!newLeaf) return
    const nodeId = uid('cnode')
    markBorn(nodeId)
    set((s) => ({
      canvas: {
        ...s.canvas,
        frames: reflowSeparate(
          s.canvas.frames.map((f) =>
            f.id === frameId
              ? placeNodeInFrame(
                  f,
                  {
                    id: nodeId,
                    leafId: newLeaf.id,
                    // 带角色开的终端：直接把 agent 配好，落下去就是那个岗位，
                    // 不用用户再在控制条上点一遍。kind 取角色钉死的，没钉就默认 claude
                    ...(roleId
                      ? {
                          agent: {
                            kind: (() => {
                              const r = get().roles.find((x) => x.id === roleId)
                              // 终端代理只有 claude / codex；角色钉 omp（对话专用）时退回 claude
                              return r && (r.kind === 'claude' || r.kind === 'codex') ? r.kind : 'claude'
                            })(),
                            roleId
                          } as NodeAgent
                        }
                      : {}),
                    x: 0,
                    y: 0,
                    w: NODE_W,
                    h: NODE_H
                  },
                  s.canvas.frames
                )
              : f
          ),
          spaceGroupOf(s)
        )
      }
    }))
    return newLeaf.id
  },

  // 与 addTerminalNode 同构，只把「开哪种 leaf」换掉。**刻意不复用它加参数** ——
  // 那会让一个函数同时负责两种 pane，而两者往后会各自长出自己的选项
  // （终端有角色/命令预填，agent 有 CLI 与审批模式）。
  //
  // 走 openAgentPane 那条路：它和 openTerminal 逐条对齐，唯一差别是**不 spawn pty**
  // —— agent 面板在用户发第一条消息之前不占任何进程。
  revealAgentSession: async (sessionId, fallback) => {
    const st = get()
    // ① 这个会话挂在哪个 leaf 上。**leaf 才是会话本体** —— 画布节点只是它的可见性，
    //    摘掉节点会话照样活着（removeNode 一行都没碰 leaf），所以这里总是找得到。
    let leafId: string | undefined
    /** 没有节点时存档名是 pane.historyKey；挂上节点就改按节点认，得把它写成 chatId，不然这段的记录对不上（见 historyMount.ts） */
    let historyKey: string | undefined
    let projectId: string | null | undefined
    for (const t of st.tabs) {
      const hit = collectLeaves(t.root).find(
        // 也认 leaf id：交给另一段对话的活，第一条没发出去时那段还没有会话号
        (l) => l.pane.kind === 'agent' && (l.pane.sessionId === sessionId || l.id === sessionId)
      )
      if (hit) {
        leafId = hit.id
        historyKey = hit.pane.kind === 'agent' && hit.pane.owner !== 'assistant' ? hit.pane.historyKey : undefined
        projectId = t.projectId
        break
      }
    }
    if (!leafId) {
      if (!fallback) return false
      const proj = st.projects.find(
        (p) => p.path && (fallback.cwd === p.path || fallback.cwd.startsWith(`${p.path}/`))
      )
      const created = await get().openAgentPane({
        projectId: proj?.id ?? null,
        cwd: fallback.cwd,
        role: fallback.role,
        owner: fallback.owner,
        sessionId,
        // 这是用户主动点开的，就该切过去给他看
        background: false
      })
      if (!created) return false
      leafId = created
      projectId = proj?.id ?? null
    }

    // ② 已经在画布上了 → 只要把视野挪过去，别重复挂一个
    for (const f of st.canvas.frames) {
      const n = f.nodes.find((x) => x.leafId === leafId)
      if (n) {
        st.focusCanvasNode(f.id, n.id)
        return true
      }
    }

    // ③ 不在画布上（默认就是这个状态）→ 挂进它所属项目的 Frame。
    //    优先当前正看着的那个，否则退回这个项目的第一个 Frame。
    //    Frame 没有「当前」这个概念（CanvasScene 里没有 activeFrameId），
    //    取这个项目的第一个即可 —— 团队 agent 都是在项目的 Frame 里派出去的。
    const frame = st.canvas.frames.find((f) => f.projectId === projectId)
    if (!frame) return false
    const nodeId = uid('cnode')
    markBorn(nodeId) // 用户点开的、刚挂上画布的节点，跟新建同一个手感
    set((s) => ({
      canvas: {
        ...s.canvas,
        frames: reflowSeparate(
          s.canvas.frames.map((f) =>
            f.id === frame.id
              ? placeNodeInFrame(
                  f,
                  { id: nodeId, leafId: leafId as string, x: 0, y: 0, ...(historyKey ? { chatId: historyKey } : {}), ...newAgentSize(s.canvas.viewport.scale) },
                  s.canvas.frames
                )
              : f
          ),
          spaceGroupOf(s)
        )
      }
    }))
    get().rekeyChatStatus()
    get().focusCanvasNode(frame.id, nodeId)
    return true
  },

  hideAgentSession: (sessionId) => {
    const st = get()
    let leafId: string | undefined
    for (const t of st.tabs) {
      const hit = collectLeaves(t.root).find(
        (l) => l.pane.kind === 'agent' && l.pane.sessionId === sessionId
      )
      if (hit) {
        leafId = hit.id
        break
      }
    }
    if (!leafId) return false
    for (const f of st.canvas.frames) {
      const n = f.nodes.find((x) => x.leafId === leafId)
      if (n) {
        // **不能走 removeNode** —— 它的尾巴上有一句 `closeLeaf(tab.id, leafId)`，
        // 那是「关掉这个节点」的完整语义，连 leaf 一起关掉。
        // 2026-08-20 真机验证抓到：收起之后 leaf 没了，于是再也点不开
        // （leafSurvivedHide=false、reRevealed=false）。
        //
        // 这里要的是**只摘可见性**：leaf、聊天记录、resumeId 全留着，
        // 点面板还能原样打开。真要结束会话走的是面板上那颗「停」。
        const nodeId = n.id
        const frameId = f.id
        set((st) => ({
          canvas: {
            ...st.canvas,
            frames: reflowFrames(
              st.canvas.frames.map((fr) =>
                fr.id === frameId ? { ...fr, nodes: fr.nodes.filter((x) => x.id !== nodeId) } : fr
              )
            )
          },
          // 收起的正好是最大化的那个 → 一并清掉，别留一个指向已摘节点的引用
          maximizedNode: st.maximizedNode?.nodeId === nodeId ? null : st.maximizedNode
        }))
        return true
      }
    }
    return false
  },

  addAgentNode: async (frameId, allOpts) => {
    const { nodeSize, ...opts } = allOpts ?? {}
    const frame = get().canvas.frames.find((f) => f.id === frameId)
    if (!frame) return undefined
    // 从历史开一段到画布上（抽屉对话层，P2c-1 任务 11）：historyKey 要写成新节点的 chatId（见 historyMount.ts 的 newNodeHistory）；
    // 这段记录已经挂着（画布节点或分屏里的对话）就不建 leaf、不建节点。没给 historyKey 的入口（别的调用方都是）这里什么都不变
    if (!newNodeHistory(get().canvas.frames, get().tabs, opts.historyKey)) return undefined
    // Awaiting registration may interleave two manual opens. Bind exactly the leaf created for this request.
    const leafId = await get().openAgentPane({ projectId: frame.projectId, ...opts })
    if (!leafId) return undefined
    // 等 openAgentPane 那一拍里同一段被别处挂上了：中止——关掉刚开的这个对话、不放节点（不退化成两个面板续接同一个 CLI 会话、写同一份记录）。
    // 这里到下面的 set 之间没有 await，查完就放
    const chat = newNodeHistory(get().canvas.frames, get().tabs, opts.historyKey, leafId)
    if (!chat) {
      const tab = get().tabs.find((t) => collectLeaves(t.root).some((l) => l.id === leafId))
      if (tab) get().closeTab(tab.id)
      return undefined
    }
    const nodeId = uid('cnode')
    markBorn(nodeId)
    set((s) => ({
      canvas: {
        ...s.canvas,
        frames: reflowSeparate(
          s.canvas.frames.map((f) =>
            f.id === frameId
              ? placeNodeInFrame(
                  f,
                  { id: nodeId, leafId, x: 0, y: 0, ...chat, ...(nodeSize ?? newAgentSize(s.canvas.viewport.scale)) },
                  s.canvas.frames
                )
              : f
          ),
          spaceGroupOf(s)
        )
      }
    }))
    return leafId
  },

  prefillTerminal: async (cmd, opts) => {
    const s = get()

    // 画布模式且有顶层 Frame → 开成画布上的终端节点（用户正看着那儿）；否则退回普通新终端
    const frame = s.viewMode === 'canvas' ? s.canvas.frames.find((f) => !f.parentId) : undefined
    const retryHome = () => { void get().prefillTerminal(cmd, { ...opts, cwdFallback: 'home' }) }
    const leafId = frame
      ? await get().addTerminalNode(frame.id, undefined, { cwdFallback: opts?.cwdFallback, onRetryHome: retryHome })
      : await get().openTerminal({ cwdFallback: opts?.cwdFallback, onRetryHome: retryHome })
    if (!leafId) return
    const leaf = get().tabs.flatMap(t => collectLeaves(t.root)).find(l => l.id === leafId)
    if (leaf?.pane.kind !== 'terminal') return
    // run=true 时把回车一起送出去。**这条路只有「用户在确认弹窗里点过安装」才走得到** ——
    // 命令本身来自 agentInstall 的固定方案（我们自己按平台挑的），不是外部输入。
    // 仍然送进**终端**而不是后台执行：装完还要 `claude login`（那步绕不过去）、
    // 公司网络/代理失败时报错摆在眼前比一句「安装失败」有用，
    // 这两条是 agentInstall.ts 开头写的理由，和「是否静默」无关，所以保留。
    void writeWhenShellReady(get, leafId, opts?.run ? cmd + '\r' : cmd)
    // 顺手把画布挪到这个新终端上，不然它可能落在视口外
    if (frame) {
      const node = get().canvas.frames.find((f) => f.id === frame.id)?.nodes.find((n) => n.leafId === leaf.id)
      if (node) get().focusCanvasNode(frame.id, node.id)
    }
  },

  showBotPane: (key, title, frameId, quiet = false) => {
    const s = get()
    const frames = s.canvas.frames
    if (frameId && projectIdOfFrame(frames, frameId) !== key.projectId) return false
    const frame = frameId
      ? frames.find((f) => f.id === frameId)
      : frames.find((f) => !f.parentId && f.projectId === key.projectId)
    const reveal=(f:string,n:string)=>quiet||revealBotNode(s.viewMode,!!s.maximizedNode,f,n,{
      fit:(frameId,nodeId)=>get().focusCanvasNode(frameId,nodeId,{fit:true}),
      maximize:(frameId,nodeId)=>get().setMaximizedNode({frameId,nodeId})
    })
    const leafId = get().openBotPaneLeaf(key, title, quiet)
    if (!leafId) return false
    const present = frames.find((f) => f.nodes.some((n) => n.leafId === leafId))
    if (present) {
      if (projectIdOfFrame(frames, present.id) !== key.projectId) return false
      const n = present.nodes.find((n) => n.leafId === leafId)!
      reveal(present.id,n.id)
      return true
    }
    // Off-canvas project: do not invent a Frame; its work order remains available in the picker.
    if (!frame) return true
    const nodeId = uid('cnode')
    markBorn(nodeId)
    set((st) => {
      const node = { id: nodeId, leafId, name: title, x: 0, y: 0, ...newAgentSize(st.canvas.viewport.scale) }
      return { canvas: { ...st.canvas, frames: reflowSeparate(st.canvas.frames.map((f) =>
        f.id === frame.id ? placeNodeInFrame(f, node, st.canvas.frames) : f
      ), spaceGroupOf(st)) } }
    })
    reveal(frame.id,nodeId)
    return true
  },

  addBrowserNode: (frameId) => {
    if (!get().canvas.frames.some(f=>f.id===frameId)) return
    const id = uid('cnode')
    markBorn(id)
    set((s) => ({
      canvas: {
        ...s.canvas,
        frames: reflowSeparate(
          s.canvas.frames.map((f) =>
            f.id === frameId
              ? placeNodeInFrame(
                  f,
                  { id, pane: { kind: 'web', url: null }, x: 0, y: 0, w: 480, h: 340 },
                  s.canvas.frames
                )
              : f
          ),
          spaceGroupOf(s)
        )
      }
    }))
    trackLocal('canvas')
  },

  addWebNode: (frameId, url, options) => {
    if (!get().canvas.frames.some(f=>f.id===frameId)) return
    const id = uid('cnode')
    markBorn(id)
    set((s) => ({
      canvas: {
        ...s.canvas,
        // 同 addFileNode：内容模块超上限就清最早的（nodeCap.ts）
        frames: reflowSeparate(
          capContent(
            s.canvas.frames.map((f) =>
              f.id === frameId
                ? placeNodeInFrame(f, { id, pane: { kind: 'web', url }, x: 0, y: 0, w: 480, h: 340 }, s.canvas.frames)
                : f
            ),
            frameId
          ),
          spaceGroupOf(s)
        )
      }
    }))
    trackLocal('canvas')
    // 聚焦到新建的浏览器节点（画布 pan 过去）
    if (options?.focus !== false) get().focusCanvasNode(frameId, id)
  },

  setNodeUrl: (frameId, nodeId, url) =>
    set((s) => ({
      canvas: {
        ...s.canvas,
        frames: s.canvas.frames.map((f) =>
          f.id === frameId
            ? {
                ...f,
                nodes: f.nodes.map((n) =>
                  n.id === nodeId && n.pane?.kind === 'web'
                    ? { ...n, pane: { ...n.pane, url } }
                    : n
                )
              }
            : f
        )
      }
    })),

  setWebNodeTitle: (frameId, nodeId, title) =>
    set((s) => ({
      canvas: {
        ...s.canvas,
        frames: s.canvas.frames.map((f) =>
          f.id === frameId
            ? {
                ...f,
                nodes: f.nodes.map((n) =>
                  n.id === nodeId && n.pane?.kind === 'web'
                    ? { ...n, pane: { ...n.pane, title } }
                    : n
                )
              }
            : f
        )
      }
    })),

  focusCanvasNode: (frameId, nodeId, opts) => {
    const spaceBefore = get().canvas.activeSpaceId
    get().ensureSpaceForFrame(frameId) // 先切到它所在的空间，再读镜头
    const s = get()
    // 跨空间不滑（同 focusFreeNode）：切空间自带淡入，换了一张画布没有「从哪滑过来」
    const crossSpace = s.canvas.activeSpaceId !== spaceBefore
    const f = s.canvas.frames.find((x) => x.id === frameId)
    const n = f?.nodes.find((x) => x.id === nodeId)
    if (!f || !n) return
    const vp = document.querySelector('.canvas-viewport') as HTMLElement | null
    const vw = vp?.clientWidth ?? window.innerWidth
    const vh = vp?.clientHeight ?? window.innerHeight
    // 默认保持当前缩放只平移；fit 时缩到整个节点看得全（只缩小不放大，见 fitScale.ts）。
    // 折叠的 Frame 里节点高度按 HEAD 算没有意义，但 fit 只用 n.w/n.h，
    // 拿到的就是这个节点自己的尺寸，不受 Frame 折叠影响
    const scale = opts?.fit
      ? fitScale({ w: n.w, h: n.h }, { w: vw, h: vh }, s.canvas.viewport.scale)
      : s.canvas.viewport.scale
    const cx = f.x + n.x + n.w / 2
    const cy = f.y + n.y + n.h / 2
    get().setViewport({ x: vw / 2 - cx * scale, y: vh / 2 - cy * scale, scale }, { glide: !crossSpace })
  },

  // 一键整理：以左上角为基准，按模块自身大小做「行式打包」重排——
  // 同一行顶端对齐、行间等距，宽度放不下就换行；不改模块大小，只改位置。
  tidyFrame: (frameId) =>
    set((s) => {
      const frame = s.canvas.frames.find((f) => f.id === frameId)
      if (!frame || !frame.nodes.length) return s
      // 若 Frame 里有子 Frame，模块从子 Frame 下方开始排，避免压住它们
      const childBottom = s.canvas.frames
        .filter((c) => c.parentId === frameId)
        .reduce((m, c) => Math.max(m, c.y - frame.y + (c.collapsed ? HEAD : c.h)), 0)
      const startY = childBottom ? childBottom + GAP : HEAD + PAD
      // 终端优先排到第一行左上，其余模块跟在后面；同档内保持阅读顺序。
      // 规则本身连同「怎么认出终端」都在 canvas/tidyOrder.ts，那边有 9 个测试锁着 ——
      // 写错了不会崩、只会表现成「整理完终端不在第一行」，是要靠测试才抓得住的那类。
      const order = tidyOrder(frame.nodes)
      const placed = gridPlace(order, { gap: GAP, startX: PAD, startY })
      // 按原数组顺序写回（数组下标即 z 序，不要因排序改变层级）
      const frames = s.canvas.frames.map((f) =>
        f.id === frameId
          ? { ...f, nodes: f.nodes.map((n) => ({ ...n, ...(placed.get(n.id) ?? {}) })) }
          : f
      )
      return { canvas: { ...s.canvas, frames: reflowSeparate(frames, spaceGroupOf(s)) } }
    }),

  // 重命名画布节点 → 同步分屏那边的标签名（两个模式的终端名双向一致）
  mountChatHistory: (frameId, nodeId, chatId) => {
    if (!canMountHistory(get().canvas.frames, frameId, nodeId, chatId)) return false
    set(s => ({ canvas: { ...s.canvas, frames: s.canvas.frames.map(f => f.id === frameId
      ? { ...f, nodes: f.nodes.map(n => n.id === nodeId ? { ...n, chatId } : n) } : f) } }))
    return true
  },

  startNewChat: (frameId, nodeId, manualRoleChoice = false) => {
    const node = get().canvas.frames.find(f => f.id === frameId)?.nodes.find(n => n.id === nodeId)
    if (!node) return undefined
    const leafId = node.leafId
    // 用 uid 拿一个不会撞的新 key。**带随机段无所谓** —— 它跟着节点落盘，
    // 不像 leafId 那样每次重启重新生成（那正是聊天记录以前读不回来的原因）
    const next = uid('chat')
    set((s) => ({
      ...(manualRoleChoice ? { tabs: s.tabs.map(t => {
        const leaf = leafId && collectLeaves(t.root).find(l => l.id === leafId)
        return leaf && leaf.pane.kind === 'agent' && !leaf.pane.owner && !leaf.pane.manualRoleChoice
          ? { ...t, root: updatePane(t.root, leaf.id, { ...leaf.pane, manualRoleChoice: true }) } : t
      }) } : {}),
      canvas: {
        ...s.canvas,
        frames: s.canvas.frames.map((f) =>
          f.id === frameId
            ? { ...f, nodes: f.nodes.map((n) => (n.id === nodeId ? { ...n, chatId: next } : n)) }
            : f
        )
      }
    }))
    return next
  },

  renameNode: (frameId, nodeId, name) =>
    set((s) => {
      const trimmed = clampName(name) // 归一化 + 100 字素上限（shared/names.ts）；空 = 恢复自动标题
      const leafId = s.canvas.frames
        .find((f) => f.id === frameId)
        ?.nodes.find((n) => n.id === nodeId)?.leafId
      const frames = s.canvas.frames.map((f) =>
        f.id === frameId
          ? {
              ...f,
              nodes: f.nodes.map((n) =>
                n.id === nodeId ? { ...n, name: trimmed || undefined } : n
              )
            }
          : f
      )
      // 该节点绑定着某个 leaf → 把它所属 tab 的标题一并改掉（清空则恢复自动标题）
      const tabs = leafId
        ? s.tabs.map((t) =>
            collectLeaves(t.root).some((l) => l.id === leafId)
              ? trimmed
                ? { ...t, title: trimmed, customTitle: true }
                : {
                    ...t,
                    title: s.projects.find((p) => p.id === t.projectId)?.name ?? tr('misc.tab.terminal'),
                    customTitle: false
                  }
              : t
          )
        : s.tabs
      return { canvas: { ...s.canvas, frames }, tabs }
    }),

  setNodeAgent: (frameId, nodeId, agent) =>
    set((s) => ({
      canvas: {
        ...s.canvas,
        frames: s.canvas.frames.map((f) =>
          f.id === frameId
            ? {
                ...f,
                nodes: f.nodes.map((n) =>
                  n.id === nodeId ? { ...n, agent: agent ?? undefined } : n
                )
              }
            : f
        )
      }
    })),

  setNodeComponentProps: (frameId, nodeId, props) =>
    set((s) => ({
      canvas: {
        ...s.canvas,
        frames: s.canvas.frames.map((f) =>
          f.id === frameId
            ? {
                ...f,
                nodes: f.nodes.map((n) =>
                  n.id === nodeId && n.component
                    ? { ...n, component: { ...n.component, props: { ...n.component.props, ...props } } }
                    : n
                )
              }
            : f
        )
      }
    })),

  maximizedNode: null,
  maxScale: 1,
  setMaxScale: (v) => set(() => ({ maxScale: v })),
  setMaximizedNode: (v) =>
    set(() => {
      // **每次进出最大化都把显示比例归 1。** 上一个模块捏到 2.5 倍之后，
      // 下一个铺满屏幕却继承那个比例，用户没法解释它是哪来的。
      if (!v) return { maximizedNode: null, maxScale: 1 }
      // **最大化 = 你要专心用这个模块，所以顺手把它选中。**
      // 画布上「未选中的模块」滚轮是拿去平移画布的（见 PaneView 的 onWheel），
      // 不选中的话铺满屏幕之后还得再点一下才能滚内容 —— 而那会儿画布已经被
      // 整个盖住了，平移根本没有意义。
      // 写在 action 里而不是四个调用点各写一遍：三种节点组件 + PaneView 都会调它。
      // 节点的 key（n: / p:）不触发 followSel（那个只认 f:），所以直接置换选中集是安全的。
      const key = v.frameId ? 'n:' + v.frameId + ':' + v.nodeId : 'p:' + v.nodeId
      // 进入最大化同样归 1（理由见上面那条注释）
      // canvasSelFromMaximize=true：标记这次的 canvasSel 是最大化的副作用，不是用户真点的
      // （见 types.ts 里这个字段的注释——mcpHandler 的 canvas_snapshot 靠它避免把截图存错项目）。
      // 还原（v 为 null 的分支）故意不清它、也不碰 canvasSel：还原历来就只清 maximizedNode，
      // 这里不改这条既有行为，只是让"是不是最大化遗留"这份标记如实反映现状，直到下一次
      // 真实选中（setCanvasSel/toggleCanvasSel/clearCanvasSel）发生为止。
      return { maximizedNode: v, maxScale: 1, canvasSel: [key], canvasSelFromMaximize: true }
    }),
  canvasSel: [],
  canvasSelFromMaximize: false,
  setCanvasSel: (keys) => set((s) => ({ canvasSel: keys, canvasSelFromMaximize: false, ...followSel(s, keys) })),
  toggleCanvasSel: (key, additive) =>
    set((s) => {
      if (additive) {
        const keys = s.canvasSel.includes(key)
          ? s.canvasSel.filter((k) => k !== key)
          : [...s.canvasSel, key]
        return { canvasSel: keys, canvasSelFromMaximize: false, ...followSel(s, keys) }
      }
      // 非累加：已是唯一选中则保持 canvasSel 不变（避免无意义重渲染），但如果这个唯一选中
      // 是最大化遗留下来的，用户现在又真实点了它一次，那份"不是真选的"标记也该跟着清掉——
      // 否则"点同一个节点两次"这种最普通的操作也会被当成没选中，把新加的守卫伤到自己人。
      if (s.canvasSel.length === 1 && s.canvasSel[0] === key) {
        return s.canvasSelFromMaximize ? { canvasSelFromMaximize: false } : s
      }
      return { canvasSel: [key], canvasSelFromMaximize: false, ...followSel(s, [key]) }
    }),
  clearCanvasSel: () =>
    set((s) => (s.canvasSel.length ? { canvasSel: [], canvasSelFromMaximize: false } : s)),

  canvasTool: 'select',
  setCanvasTool: (tool) => set({ canvasTool: tool }),
  editingSticky: null,
  setEditingSticky: (id) => set({ editingSticky: id })
})

function applyUndoStep(
  set: (partial: Partial<AppState>) => void,
  get: () => AppState,
  step: (st: UndoState, current: string) => { next: UndoState; snapshot: string } | null
): boolean {
  const st = get()
  const r = step(st.canvasUndo, snapshotOf(st.canvas))
  if (!r) return false
  const parsed = parseSnapshot(r.snapshot)
  if (!parsed) return false // 快照坏了：什么都不做，也不消耗这一步
  set({
    canvas: {
      ...st.canvas, // viewport 原样留着
      frames: parsed.frames as CanvasScene['frames'],
      shapes: parsed.shapes as CanvasScene['shapes'],
      freeNodes: parsed.freeNodes as CanvasScene['freeNodes'],
      todos: parsed.todos as CanvasScene['todos']
    },
    canvasUndo: r.next,
    // 指向已删节点的引用要清掉，理由同 removeNode 里那段：
    // canvas_get_state 会把它当 maximized 报给 AI，留着就是在骗它
    maximizedNode: null
  })
  get().pruneOrphanNodes()
  return true
}
