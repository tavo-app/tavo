// 项目切片：项目列表的增删与激活（涉及被移除项目名下标签/PTY 的清理）

import { t as tr, getLang } from '../i18n.ts'
import type { StateCreator } from 'zustand'
import type { Project, ProjectStatus } from '../../../shared/types'
import { collectLeaves } from '../layout'
import { killPanePty, pickActiveTab, projectKey } from './shared'
import type { AppState } from './types'
import { pickProjectForSpace, stampProjectFrames } from './spaces/spaceOps.ts'
import { spaceOfProject } from '../../../shared/spaces.ts'
import { joinSentences } from '../../../shared/i18n/joinSentences.ts'
import { frameRemovalImpact, framesWithoutProject, removalCounts } from './canvas/frameRemoval.ts'
import { relocateTabs } from './relocateCwd.ts'
import { reflowFrames } from './canvas/layout'
import { frameProjectState, projectHasTopFrame } from '../features/canvas/frameProjectState'
import { pendingPaneStarts } from './pendingPaneStarts'
import { ipcErrorText } from '../../../shared/ipcErrorText.ts'
import { interceptVectorFramesDismiss } from '../features/vector/dismissGuard.ts'

export interface ProjectsSlice {
  projects: Project[]
  activeProjectId: string | null
  loadProjects: () => Promise<void>
  /** 文件夹找不到的项目 id（侧栏标「找不到文件夹」、文件树换文案）。
   *  来源两条：主进程 projects:checkPaths 的整表结果（refreshMissingProjects），
   *  以及开终端时撞到 EAS_CWD_MISSING 的即时标记（markProjectMissing）。
   *  文件夹回来了下一次 refresh 自然清掉，用户不用做什么 */
  missingProjectIds: string[]
  /** 项目列表文件坏了、原文已复制留底（主进程 projects:state）。侧栏空状态据此多说一句；loadProjects 时问一次 */
  projectsDamaged: boolean
  /** 问主进程一遍哪些项目文件夹不见了，整表替换。loadProjects 之后、窗口重新获得焦点时（App.tsx，2 秒节流）调 */
  refreshMissingProjects: () => Promise<void>
  /** 即时标记一个项目文件夹缺失（建终端撞到 cwd 不存在时，cwdMissingFlow 调） */
  markProjectMissing: (id: string) => void
  /** 让用户重新选这个项目的文件夹。取消 → 什么都不变；选中的文件夹已是别的项目 → 弹确认框说明是哪个、可直接再选 */
  relocateProject: (id: string) => Promise<void>
  /** Frame 标题栏「重新添加」：单选文件夹；新项目 / 没有顶层 Frame 的已登记项目 → 把这个空壳 Frame 改绑过去并重开节点；
   *  已登记且画布上已有它的顶层 Frame → 不改绑，弹确认框说明 */
  readdFrameProject: (frameId: string) => Promise<void>
  /** spaceId：新项目归哪个空间，不给 = 当前空间 */
  addProject: (spaceId?: string) => Promise<void>
  /** 直接移除，不问。**UI 入口不要用它** —— 走 requestRemoveProject（带确认）。
   *  留着是给确认框的 onConfirm 和测试用的。 */
  removeProject: (id: string) => Promise<void>
  /** 带二次确认的移除。文案会说清「会终止几个正在跑的终端」和「什么找不回来」。
   *  onCancel：用户在确认框里点取消 / 按 Esc / 点遮罩时调用（横滑移除的行靠它复位，别的入口不用传） */
  requestRemoveProject: (id: string, onCancel?: () => void) => Promise<void>
  /** 改项目显示名（不动磁盘目录）。连带同步那些「还没被用户手动改过名」的
   *  画布 Frame 和标签标题 —— 它们的名字本来就是创建时从项目名拷过来的快照。 */
  renameProject: (id: string, name: string) => Promise<void>
  renameProjectFolder: (id: string, newName: string) => Promise<string | null>
  /** 设/清回归命令（合并预检时报给用户，回归由用户自己跑并登记）。空串 = 清掉，回落到 package.json 推断 */
  setProjectTestCmd: (id: string, cmd: string) => Promise<void>
  /** 切到某个项目（侧栏点项目、看板点卡片……）。**只切项目，不碰任何提醒。**
   *
   *  它原来还会顺手把该项目**全部**终端的 attentionPtys 清掉，语义写的是
   *  「这个项目我来看了」。那条默认行为已经删掉，理由有三：
   *  ① 规格 §1.2 把清除定义成逐终端的「那一个被聚焦到眼前」，machine.test.ts
   *     专门锁着「清一个不影响同项目另一个」；批量清与它直接冲突。
   *  ② 它会连 approval 一起清（clearAttention 还连带删掉 ptyApproval / approvalSentAt），
   *     而切项目时你只会落到其中一个标签——另一个标签里那个卡在权限框上的
   *     CLI 就此失去全部指示，而 approval 是唯一「不管就永远卡着」的状态。
   *  ③ 它本来就不自洽：开头 `activeProjectId === id` 就早退，点一个**已经激活**的
   *     项目一个都不清，同一个手势的效果取决于你上一次点的是谁。
   *  真正该清的那一个由两条路负责，都是逐终端的：focusTerminal（从状态面点过去，
   *  见 features/status/useStatus.ts）、以及终端拿到输入焦点时 TerminalView 的
   *  focusin → clearAttention。切项目后落地的那个终端会经第二条自动清掉。 */
  setActiveProject: (id: string | null) => void
  /** 打/清项目状态标签（null = 未分类）。**这是状态的唯一写入口** ——
   *  看板拖拽、画布 Frame 右键、分屏 tab 右键都走它，各写各的迟早对不上 */
  setProjectStatus: (id: string, status: ProjectStatus | null) => Promise<void>
  /** 一次性迁移：旧存档把状态记在 canvas.json 的 frame.status 上。
   *  搬到项目里，搬完清掉旧字段，免得两处并存以后打架。启动时调一次。 */
  migrateFrameStatus: () => Promise<void>
}

export const createProjectsSlice: StateCreator<AppState, [], [], ProjectsSlice> = (set, get) => ({
  projects: [],
  activeProjectId: null,
  missingProjectIds: [],
  projectsDamaged: false,

  refreshMissingProjects: async () => {
    // 包一层 then：任何意外（含同步抛错）都不能把调用它的 loadProjects 带崩
    const ids = await Promise.resolve()
      .then(() => window.api.projects.checkPaths())
      .catch(() => null)
    if (!ids) return // 问不到就保持原样，别把已知缺失清掉
    const cur = get().missingProjectIds
    // 内容没变就不 set：窗口每次获得焦点都会调，别让订阅者白白重渲染
    if (ids.length === cur.length && ids.every((id) => cur.includes(id))) return
    set({ missingProjectIds: ids })
    // 有项目的文件夹回来了（外接盘插回、改回原名）：它 Frame 里那些启动时没开成的终端占位现在补开。
    // 不补的话占位节点一直空着，要到重启才出现（materialize 幂等，只认没有 leafId 的占位）
    if (cur.some((id) => !ids.includes(id))) void get().materializeCanvas()
  },

  markProjectMissing: (id) => {
    if (get().missingProjectIds.includes(id)) return
    set((s) => ({ missingProjectIds: [...s.missingProjectIds, id] }))
  },

  relocateProject: async (id) => {
    const r = await window.api.projects.relocate(id)
    if (!r) return // 用户取消了选目录框
    if (!r.ok) {
      // 选中的文件夹已经是别的项目：说清楚是哪个，并给「重新定位…」直接再选一次（不默默什么都不发生）
      if (r.reason === 'taken') {
        get().requestConfirm({
          message: tr('misc.project.relocateTaken', { name: r.name }),
          confirmLabel: tr('misc.project.relocate'),
          onConfirm: () => void get().relocateProject(id)
        })
      }
      return // gone：项目已被移除，菜单 / 按钮也跟着没了，无话可说
    }
    const oldPath = get().projects.find((p) => p.id === id)?.path
    const newPath = r.projects.find((p) => p.id === id)?.path
    // 已开着的标签 / 面板里还指着旧路径的 cwd 跟着换（等于旧路径或在它下面的才换），下次起会话不再撞旧路径
    set((s) => ({
      projects: r.projects,
      tabs: oldPath && newPath ? relocateTabs(s.tabs, id, oldPath, newPath) : s.tabs
    }))
    await get().refreshMissingProjects()
    // 文件夹换了位置：Frame 里那些因为找不到文件夹没开成的终端占位补开（幂等；refresh 清掉缺失标记时也会触发，重入由闸门合并）
    void get().materializeCanvas()
  },

  readdFrameProject: async (frameId) => {
    const frame = get().canvas.frames.find((f) => f.id === frameId)
    if (!frame) return
    const r = await window.api.projects.pickForFrame(frame.spaceId ?? get().canvas.activeSpaceId)
    if (!r) return // 取消
    const projects = await window.api.projects.list()
    set({ projects })
    const p = projects.find((x) => x.id === r.id)
    // 弹框期间这个 Frame 可能已被删 / 已改绑：以现在的画布为准
    const cur = get().canvas.frames.find((f) => f.id === frameId)
    // 弹框期间这个 Frame 已被删 / 已改绑 / 项目又回来了 → 静默放弃
    if (!p || !cur || frameProjectState(cur, projects, get().missingProjectIds) !== 'removed') return
    if (!r.created && projectHasTopFrame(get().canvas.frames, r.id, frameId)) {
      get().requestConfirm({
        message: tr('canvas.frame.readdHasFrame', { name: p.name }),
        confirmLabel: tr('canvas.frame.gotIt'),
        onConfirm: () => {}
      })
      return
    }
    get().rebindFrameProject(frameId, r.id)
    await get().refreshMissingProjects()
  },

  setProjectStatus: async (id, status) => {
    // 先本地改再落盘：拖拽时卡片要立刻跟着走，等 IPC 往返回来会有一帧的滞后感
    set((s) => ({
      projects: s.projects.map((p) =>
        p.id === id ? { ...p, status: status ?? undefined } : p
      )
    }))
    const projects = await window.api.projects.setStatus(id, status)
    set({ projects })
  },

  migrateFrameStatus: async () => {
    const s = get()
    const move: [string, ProjectStatus][] = []
    for (const f of s.canvas.frames) {
      if (!f.status || !f.projectId) continue
      const p = s.projects.find((x) => x.id === f.projectId)
      // 项目自己已经有状态就不覆盖：那是用户在新版里设的，比存档里的旧值新
      if (!p || p.status) continue
      move.push([f.projectId, f.status])
    }
    for (const [id, st] of move) await get().setProjectStatus(id, st)
    // 不管有没有搬动，只要还留着旧字段就清掉 —— 留着的话画布看一份、看板看另一份
    if (s.canvas.frames.some((f) => f.status)) get().clearFrameStatusField()
  },

  loadProjects: async () => {
    const projects = await window.api.projects.list()
    set((s) => ({
      projects,
      activeProjectId:
        s.activeProjectId && projects.some((p) => p.id === s.activeProjectId)
          ? s.activeProjectId
          : (projects[0]?.id ?? null)
    }))
    // 不 await：启动时 loadCanvas 排在 loadProjects 后面，一个卡住的网络盘不能把画布加载拖住。
    // 结果回来时照常标记；materialize 遇到已标缺失的项目就跳过它的终端，没回来之前的撞上了也只静默标记（quietMissing）
    void get().refreshMissingProjects()
    // 同样不 await：列表文件坏了且已留底 → 侧栏空状态说一句（问不到 = 当没坏，不挡启动）
    void window.api.projects
      .state()
      .then((r) => set({ projectsDamaged: r?.damaged === true }))
      .catch(() => set({ projectsDamaged: false }))
  },

  addProject: async (spaceId) => {
    const before = get().projects.map((p) => p.id)
    let projects: Project[]
    try {
      projects = await window.api.projects.addViaDialog(spaceId ?? get().canvas.activeSpaceId)
    } catch (e) {
      // 列表读不到时主进程拒绝保存（dialogs.projects.unreadable，已是词典文案）：照原话说出来，别静默无效
      get().showSpaceToast({ text: ipcErrorText(e), actions: [] })
      return
    }
    const added = projects.find((p) => !before.includes(p.id))
    if (added) {
      // 切到新项目；它还没有任何标签，右侧显示空状态
      set({ projects, activeProjectId: added.id, activeTabId: null })
      get().touchProject(added.id)
    } else {
      set({ projects })
    }
  },

  /** 带确认的移除项目。**三个 UI 入口都该走它，不要直接调 removeProject。**
   *
   *  项目内标准不一致是这条的由来：画布上删**一个**节点都要二次确认、还会把
   *  「会终止 N 个正在运行的终端」写进文案（CanvasStage 里那段），而删项目
   *  一次确认都没有 —— 它的后果更大：该项目全部终端被 kill、全部 tab 没了、
   *  画布上那些节点的摆放也没了（它的 Frame 现在也会一起移除，见 removeProject）。
   *
   *  项目文件不受影响（那部分可逆），不可逆的是布局、tab 结构和正在跑的进程。 */
  requestRemoveProject: async (id, onCancel) => {
    const s = get()
    const tabs = s.tabs.filter((t) => t.projectId === id)
    const name = s.projects.find((p) => p.id === id)?.name ?? tr('misc.project.thisProject')
    // 要关的终端 = 本项目标签里的 ＋ 挂在别的标签上、但摆在本项目 Frame（含子 Frame）里的 ——
    // 后者 removeProject 也会逐个 closeLeaf，文案得算上（口径同 requestRemoveFrame）
    const frameLeafIds = new Set(
      s.canvas.frames.filter((f) => f.projectId === id).flatMap((f) => frameRemovalImpact(s.canvas.frames, f.id).leafIds)
    )
    const { ptyIds } = removalCounts(
      s.tabs.flatMap((t) => collectLeaves(t.root).filter((l) => t.projectId === id || frameLeafIds.has(l.id))).map((l) => l.pane)
    )
    // 「正在跑命令的有几个」——照 CanvasStage 那段的口径，先问一次再写进文案
    const busy = ptyIds.length ? await window.api.pty.busyByIds(ptyIds).catch(() => []) : []
    const parts = [tr('misc.project.removeAsk', { name })]
    if (busy.length) parts.push(tr('misc.project.removeBusy', { n: busy.length }))
    else if (ptyIds.length) parts.push(tr('misc.project.removeClosing', { n: ptyIds.length }))
    if (tabs.length) parts.push(tr('misc.project.removeTabs', { n: tabs.length }))
    if (s.canvas.frames.some((f) => f.projectId === id)) parts.push(tr('misc.project.removeFrames'))
    parts.push(tr('misc.project.removeSafe'))
    get().requestConfirm({
      message: joinSentences(parts, getLang()), // 英文句间要空格，不能 join('')（见 docs/i18n/README.md）
      confirmLabel: tr('misc.project.remove'),
      onConfirm: () => {
        void get().removeProject(id)
      },
      onCancel
    })
  },

  removeProject: async (id) => {
    // Ask before the registry IPC: deregistration would revoke the draft's save authority.
    const frames=get().canvas.frames
    const departing=new Set(frames.filter(f=>f.projectId===id).flatMap(f=>[...frameRemovalImpact(frames,f.id).frameIds]))
    if(interceptVectorFramesDismiss(departing,()=>{void get().removeProject(id)}))return
    // **先问主进程、成功了才动画布**：列表读不到时主进程拒绝保存（dialogs.projects.unreadable），
    // 以前先摘 Frame、关终端再调 IPC，失败了项目还在列表里、它的 Frame 和终端却已经没了。
    let projects: Project[]
    try {
      projects = await window.api.projects.remove(id)
    } catch (e) {
      get().showSpaceToast({ text: ipcErrorText(e), actions: [] })
      return
    }
    const s = get() // IPC 之后再取快照：等它的这段时间里别的操作可能已改过 store
    // 先把它的顶层 Frame 钉在项目当时的空间：Frame 下面会跟项目一起移除，可 Cmd+Z 能撤回来，
    // 撤回来时项目已不在，不带 spaceId 就会跳去第一个空间。
    // **这一步不进撤销栈**：同一次 set 换掉 canvasUndo 的引用 = 撤销订阅（store/index.ts）把它当成「撤销本身」，
    // 只把基线刷新成钉过的样子。于是紧接着的移除记下的「变化前」就是钉过的那份；
    // 要是让它自己记一步，下面的移除会落在 250ms 合并窗口里并进来，撤销回去的仍是没钉的那份（回归点）。
    // 钉上去本身看不出变化：项目在时 Frame 的空间以项目为准（spaceOfFrame）
    const gone = s.projects.find((p) => p.id === id)
    if (gone) {
      const sid = spaceOfProject(gone, s.spaces)
      set((st) => ({
        canvas: { ...st.canvas, frames: stampProjectFrames(st.canvas.frames, id, sid) },
        canvasUndo: { ...st.canvasUndo }
      }))
    }
    // 关闭被移除项目名下所有标签的 PTY，避免泄漏
    for (const tab of s.tabs.filter((t) => t.projectId === id)) {
      for (const leaf of collectLeaves(tab.root)) killPanePty(leaf.pane)
    }
    // 连它的 Frame（含子 Frame）一起移除。先收集这些 Frame 上的 leaf：属于被移除项目 tab 的
    // 上面已整体 kill、随 tab 一起没；挂在别的 tab 上的（若有）逐个 closeLeaf，免得留成孤儿。
    const mine = new Set(s.tabs.filter((t) => t.projectId === id).map((t) => t.id))
    for (const f of s.canvas.frames.filter((f) => f.projectId === id)) {
      const { frameIds, leafIds } = frameRemovalImpact(s.canvas.frames, f.id)
      for (const fid of frameIds) pendingPaneStarts.cancel('frame:' + fid)
      for (const leafId of leafIds) {
        const tab = get().tabs.find((t) => collectLeaves(t.root).some((l) => l.id === leafId))
        if (tab && !mine.has(tab.id)) get().closeLeaf(tab.id, leafId)
      }
    }
    set((st) => ({
      canvas: { ...st.canvas, frames: reflowFrames(framesWithoutProject(st.canvas.frames, id)) }
    }))
    const remainingTabs = get().tabs.filter((t) => t.projectId !== id)
    // 现读，别用开头的快照：上面的 closeLeaf 关空别的项目的标签时会改它，旧值会把那次改动盖回去
    const activeTabByProject = { ...get().activeTabByProject }
    delete activeTabByProject[projectKey(id)]

    let activeProjectId = s.activeProjectId
    let activeTabId = get().activeTabId // closeLeaf 可能已改过它，别用开头的快照
    if (s.activeProjectId === id) {
      // 回退到「当前空间」里剩下的项目，不是全局第一个（那可能在别的空间）
      activeProjectId = pickProjectForSpace(projects, s.spaces, s.canvas.activeSpaceId, null, s.lastProjectBySpace)
      activeTabId = pickActiveTab(remainingTabs, activeTabByProject, activeProjectId)
    }
    set({ projects, tabs: remainingTabs, activeProjectId, activeTabId, activeTabByProject })
    // 兜底：清掉仍指向已不存在 leaf 的节点（Frame 本身已随项目移除）。
    get().pruneOrphanNodes()
  },

  renameProject: async (id, name) => {
    const old = get().projects.find((p) => p.id === id)?.name
    const projects = await window.api.projects.rename(id, name)
    const next = projects.find((p) => p.id === id)?.name
    if (!next || next === old) {
      set({ projects })
      return
    }
    set((s) => ({
      projects,
      // Frame 名等于旧项目名 = 用户没手动改过它（创建时就是拷的项目名），跟着更新；
      // 已经被改成别的了就别动 —— 那是用户自己起的名字
      canvas: {
        ...s.canvas,
        frames: s.canvas.frames.map((f) =>
          f.projectId === id && f.name === old ? { ...f, name: next } : f
        )
      },
      // 标签标题有 customTitle 明确标记「用户改过」，直接照它判断
      tabs: s.tabs.map((t) => (t.projectId === id && !t.customTitle ? { ...t, title: next } : t))
    }))
  },

  setProjectTestCmd: async (id, cmd) => {
    const projects = await window.api.projects.setTestCmd(id, cmd)
    set({ projects })
  },

  /** 真改盘上的目录名。返回错误文案，成功返回 null。
   *  不自己弹提示：调用方知道该把错误显示在哪里 */
  renameProjectFolder: async (id: string, newName: string): Promise<string | null> => {
    const r = await window.api.projects.renameFolder(id, newName)
    if (!r.ok) return r.error ?? tr('misc.project.renameFailed')
    if (r.projects) set({ projects: r.projects })
    return null
  },

  setActiveProject: (id) => {
    const s = get()
    if (s.activeProjectId === id) return
    // 不动 attentionPtys —— 见上面接口声明处那三条理由。
    set({
      activeProjectId: id,
      activeTabId: pickActiveTab(s.tabs, s.activeTabByProject, id)
    })
  }
})
