// 画布模式**左侧**资源抽屉：项目列表 + 文件树。整体可收起、分区可折叠。
// （2026-08-13 左右对调过：这个抽屉从右挪到了左，知识库抽屉从左挪到了右。
//  实际定位见 canvas.css 的 `.canvas-drawer { left: 8px }` 与 `.wiki-drawer { right: 8px }`。）
// 拖项目 → 落画布生成 Frame（画布上已有则聚焦）；双击项目 → 新开终端。
// 项目下面一层对话（空间 → 项目 → 对话，ACP 通用化 P2c-1 任务 11）：画布上有顶层 Frame 的项目行最前多一个展开箭头，
// 对话行在 DrawerChats.tsx、数据在 drawerChatsModel.ts、点行在 drawerChatOpen.ts；订阅都在本组件列表层一次（见 chatToggles 那一段）。
// 文件树复用 FileTree（拖文件入画布在下一步接入）。

import { Fragment, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useResourceDrawerMotion } from './useResourceDrawerMotion.ts'
import { shortcutHit } from '../../shortcutHit'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import type { Project } from '../../../../shared/types'
import { resolveSpaceId, spaceOfProject } from '../../../../shared/spaces.ts'
import { spaceName } from '../../store/spacesSlice'
import { collectLeaves } from '../../layout'
import type { PaneState } from '../../layout'
import { FileTree } from '../files/FileTree'
import { paneForFile, isHtmlPath } from './media'
import { insertPointInFrame } from './dropPoint'
import { CANVAS_COMPONENTS } from './components/registry'
import type { CanvasComponentDef } from './components/registry'
import { PlusIcon, ChevronRightIcon, FilePlusIcon, FolderPlusIcon } from '../../ui/Icons'
import { HtmlOpenChoice } from './HtmlOpenChoice'
import { FileLightbox } from './FileLightbox'
import { SwipeRow } from '../../ui/SwipeRow'
import { CanvasContextMenu } from '../../ui/CanvasContextMenu'
import { projectMenuItems } from '../workspace/projectMenu'
import { liveMaximizedNode } from '../../store/canvas/selectors'
import { shellQuote } from './shellQuote'
import { elementUnderPoint } from './hitTest'
import { useProjectRows, focusTerminal } from '../status/useStatus.ts'
import { StatusIcon } from '../status/StatusIcon'
import { useCanvasDrag } from './useResizeDrag.ts'
import { confirmCanvasLeave } from '../plugins/panelBusyConfirm'
import { useChatLive } from '../agentChat/chatLive.ts'
import { useChatTitles } from '../agentChat/chatTitles.ts'
import { useTeamBriefs } from '../team/useTeamBriefs'
import { useRoleCardOf } from '../team/useRoleCardOf'
import { isPluginRoleId } from '../team/pluginRoles'
import { usePerfTier } from '../../perfTierLive'
import { DrawerChats, DrawerChatsToggle, DrawerChatsToggleSlot, DrawerReveal } from './DrawerChats.tsx'
import { drawerFrameOf, drawerProjectChats, isProjectExpanded, toggleProjectExpanded, type DrawerProjectChats } from './drawerChatsModel.ts'
import { openDrawerChat, openDrawerHistory } from './drawerChatOpen.ts'
import { BotIdentityMark } from '../projectBot/BotPortrait'

const drawerBotLead = (projectId: string, botId: string): JSX.Element => <BotIdentityMark projectId={projectId} botId={botId} showBadge={false} />

export function CanvasDrawer(): JSX.Element {
  const tr = useT()
  // 有节点最大化时让位：那是沉浸式阅读/工作，把手压在内容上很碍事
  const maximizedNode = useStore(liveMaximizedNode)
  // 开合状态放 store 而不是本地 state：右下角的基本操作条 / 缩放条在 CanvasStage 里，
  // 和抽屉是兄弟不是父子，拿不到本地 state；靠根节点 class 通知它们让位最省事
  const open = useStore((s) => s.resDrawerOpen)
  const setOpen = useStore((s) => s.setResDrawerOpen)
  const [edgeHover, setEdgeHover] = useState(false)
  const motion = useResourceDrawerMotion(open, !!maximizedNode, (e) => {
    const el = e.target as HTMLElement | null, st = useStore.getState()
    return !st.firstRunOpen && st.viewMode === 'canvas' && !el?.isContentEditable &&
      el?.tagName !== 'INPUT' && el?.tagName !== 'TEXTAREA' && shortcutHit(e, 'canvas.drawer-files')
  })
  /** 项目行右键菜单的落点 */
  const [projMenu, setProjMenu] = useState<{ x: number; y: number; id: string } | null>(null)
  const [projOpen, setProjOpen] = useState(true)
  const [filesOpen, setFilesOpen] = useState(true)
  /** 头部两个新建按钮 → 文件树。nonce 变一次触发一次；
   *  用计数器而不是 ref，是和 FileTree 已有的 refreshKey 同一种模式 */
  const [createReq, setCreateReq] = useState<{ kind: 'file' | 'dir'; nonce: number } | undefined>()
  /** 拖 .html 进画布时的「渲染还是源码」选择。place 把落点信息包起来，
   *  等用户选完再真正建节点 —— 那会儿 Frame 可能已经 reflow 过，所以里面要重新取 */
  const [htmlPick, setHtmlPick] = useState<{
    x: number
    y: number
    path: string
    place: (pane: PaneState) => void
  } | null>(null)
  /** 双击文件树里的文件 → 灯箱看原始文件（是啥文件就显示什么）。一次只开一个 */
  const [infoPath, setInfoPath] = useState<string | null>(null)
  const [compOpen, setCompOpen] = useState(true)
  const [projH, setProjH] = useState(180)
  // 往画布上拖（项目 / 文件夹 / 文件 / 组件）与分区分隔线都走共用画布拖拽：期间 iframe/webview 不接鼠标，
  // 松在插件面板上也收得到 mouseup（2026-09-29 插件 iframe 始终接收指针）；失焦 / Escape / 丢了 mouseup
  // 收尾时不落点，只清拖影和高亮。落点判定照旧用 elementUnderPoint：iframe 不参与命中，
  // 命中的是它外层的节点 / .cframe，closest 判定不变。
  const beginDrag = useCanvasDrag()
  const [compH, setCompH] = useState(110)
  const projects = useStore((s) => s.projects)
  const spaces = useStore((s) => s.spaces)
  const rawActiveSpaceId = useStore((s) => s.canvas.activeSpaceId)
  const activeSpaceId = resolveSpaceId(rawActiveSpaceId, spaces)
  const spaceGroups = useMemo(() => {
    const order = [activeSpaceId, ...spaces.map((s) => s.id).filter((id) => id !== activeSpaceId)]
    return order
      .map((id) => ({ space: spaces.find((s) => s.id === id), projects: projects.filter((p) => spaceOfProject(p, spaces) === id) }))
      .filter((g): g is { space: (typeof spaces)[number]; projects: typeof projects } => !!g.space && g.projects.length > 0)
  }, [projects, spaces, activeSpaceId])
  const activeProjectId = useStore((s) => s.activeProjectId)
  const setActiveProject = useStore((s) => s.setActiveProject)
  const openTerminal = useStore((s) => s.openTerminal)
  const addProject = useStore((s) => s.addProject)
  const removeProject = useStore((s) => s.requestRemoveProject)
  const addProjectFrame = useStore((s) => s.addProjectFrame)
  const addFileNode = useStore((s) => s.addFileNode)
  const addSubFrame = useStore((s) => s.addSubFrame)
  const addComponentNode = useStore((s) => s.addComponentNode)
  const setViewport = useStore((s) => s.setViewport)
  const frames = useStore((s) => s.canvas.frames)
  const canvasSel = useStore((s) => s.canvasSel)
  const rows = useProjectRows()
  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null

  // ---- 项目下面的对话层（ACP 通用化 P2c-1 任务 11，样子照 demo 第 3 屏）：订阅全在这里、列表层一次，不是每个展开的项目各订一份 ----
  // 展开状态：默认只展开当前项目，用户点过箭头的以用户为准（不落盘）。数据只算展开着的项目（drawerChatsModel.ts），按 JSON 指纹订阅（同 useProjectRows）：
  // 拖节点 / 改布局这类与对话无关的变化指纹不变、chatData 引用不变，DrawerChats（memo）不重渲染——每行有 SmoothWidth，别让它跟着画布每帧量。
  const [chatToggles, setChatToggles] = useState<Record<string, boolean>>({})
  const expandedIds = useMemo(
    () => projects.filter((p) => isProjectExpanded(p.id, activeProjectId, chatToggles)).map((p) => p.id),
    [projects, activeProjectId, chatToggles]
  )
  const chatTitles = useChatTitles()
  const aiChatTitle = tr('status.machine.aiChat')
  const chatKey = useStore((s) => JSON.stringify(drawerProjectChats(expandedIds, {
    tabs: s.tabs,
    frames: s.canvas.frames,
    raw: { runningPtys: s.runningPtys, attentionPtys: s.attentionPtys, ptyApproval: s.ptyApproval, ptyTiming: s.ptyTiming, ptyAsking: s.ptyAsking },
    chatTitleOf: (leafId) => chatTitles.get(leafId),
    fallbackTitle: aiChatTitle
  })))
  const chatData = useMemo(() => JSON.parse(chatKey) as Record<string, DrawerProjectChats>, [chatKey])
  // 行上的 agent / 模型（DrawerChats 里只经 chatRowMetaOf 合）、角色头像、低性能档的静止帧：同样整张抽屉一份
  const chatLive = useChatLive()
  const chatBriefs = useTeamBriefs()
  const roleCardOf = useRoleCardOf(Object.values(chatData).some((d) => d.chats.some((c) => isPluginRoleId(c.roleId))))
  const stillFaces = usePerfTier()?.tier === 'low'

  // 该项目的 Frame 是否被选中（画布里点选 Frame → 抽屉对应项高亮）
  const projectFrameSelected = (pid: string): boolean =>
    frames.some((f) => f.projectId === pid && canvasSel.includes('f:' + f.id))

  // 该项目是否有终端「在等你」——用于条目呼吸高亮。
  // 走 rows（上面 useProjectRows() 已按项目聚合好），不再自己扫一遍 tabs/attentionPtys。
  // 判据是 attn 而不是 `top !== 'running'`：后者会把「还在跑但 agent 叫了你一声」
  // （onBell / MCP notify）整类判成「只是在跑，不用呼吸」，而那是 notify 的常态。
  // 反过来，纯 running（没人叫你）attn 为 0，照旧不呼吸。见 machine.ts 的 ProjectRow。
  const projectHasAttention = (pid: string): boolean => {
    const row = rows.find((r) => r.projectId === pid)
    return !!row && row.attn > 0
  }

  // 抽屉打开时：在抽屉以外任何地方点击 → 收起（延后一拍挂载，避开"开抽屉那一下"）
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      const t = e.target as HTMLElement
      // 右键菜单和确认弹窗都是 portal 到 body 的，DOM 上不在抽屉内部但**逻辑上是抽屉的一部分**。
      // 不放过它们的话：在抽屉里右键文件点「重命名」，抽屉当场收起、重命名框跟着滑出屏幕，
      // 这个功能等于不存在。
      // data-rp-portal 是「挂在 body 上的弹层」的统一标记（文件灯箱带着它）。不放过的话：
      // 双击文件弹出灯箱，点灯箱里任何地方（包括它自己的关闭按钮）都会把抽屉一起收掉。
      if (
        t.closest?.('.canvas-ctxmenu') ||
        t.closest?.('.context-menu') ||
        t.closest?.('.confirm-overlay') ||
        t.closest?.('[data-rp-portal]')
      )
        return
      // The persistent trigger owns its toggle during motion; outside-close must not consume it first.
      if (motion.anchor.current?.contains(t)) return
      if (!t.closest?.('.canvas-drawer')) { motion.prepare(false, false); setOpen(false) }
    }
    const t = window.setTimeout(() => document.addEventListener('mousedown', onDown, true), 0)
    return () => {
      window.clearTimeout(t)
      document.removeEventListener('mousedown', onDown, true)
    }
  }, [open])

  const focusFrame = (frameId: string): void => {
    const f = useStore.getState().canvas.frames.find((x) => x.id === frameId)
    const vpEl = document.querySelector('.canvas-viewport')
    if (!f || !vpEl) return
    const scale = useStore.getState().canvas.viewport.scale
    setViewport(
      {
        x: vpEl.clientWidth / 2 - (f.x + f.w / 2) * scale,
        y: vpEl.clientHeight / 2 - (f.y + f.h / 2) * scale
      },
      { glide: true } // 「跳过去」：镜头滑过去（cameraGlide.ts，应急关闭见该文件头）
    )
  }

  // 拖项目：移动超过阈值算拖拽，落画布内生成/聚焦 Frame；未移动算点击（激活项目）
  const startProjectDrag = (project: Project, e: React.MouseEvent): void => {
    if (e.button !== 0) return
    e.preventDefault()
    const start = { x: e.clientX, y: e.clientY, started: false }
    let ghost: HTMLDivElement | null = null
    const onMove = (ev: MouseEvent): void => {
      if (!start.started) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 5) return
        start.started = true
        ghost = document.createElement('div')
        ghost.className = 'canvas-drag-ghost'
        ghost.textContent = project.name
        document.body.appendChild(ghost)
        document.querySelector('.canvas-viewport')?.classList.add('drop-active')
      }
      if (ghost) {
        ghost.style.left = ev.clientX + 12 + 'px'
        ghost.style.top = ev.clientY + 10 + 'px'
      }
    }
    const onUp = (ev?: MouseEvent): void => {
      ghost?.remove()
      const vpEl = document.querySelector('.canvas-viewport')
      vpEl?.classList.remove('drop-active')
      if (!ev) return // 不是真松手：既不算点击也不落点
      if (!start.started) {
        // 点击项目，两档（先判上面这档，不叠加）——和双击弹出的项目列表同一套规则：
        //
        // ① 该项目有终端在等你（attn > 0，含「还在跑但叫了你」）→ 交给 focusTerminal，
        //    跳到最该看的那一个（row.focusPtyId 已经按同一口径挑好）。
        //    原来这里是自己那套：setActiveProject 顺手批量清整个项目 + 再手动逐个
        //    clearAttention 一遍 + `if (frame) focusFrame(...)`。两个毛病全占了——
        //    **批量清**（machine.test.ts 专门锁着「清一个不影响同项目另一个」），
        //    以及**不保证可见就清**（项目还没上画布时 frame 为 undefined，focusFrame
        //    整个跳过，画面一动不动，提醒却已经没了）。而这一轮刚把这行的徽标从
        //    「待处理」升级成 icon + 计数：它现在明确告诉你有 3 个，点一下 3 个一起没。
        // ② 没有任何状态 → 维持原来的「激活项目 + 居中到该项目 Frame」。
        // 记一次「用户主动打开了这个项目」，供双击菜单的「最近使用」排序用。
        // 埋在这里而不是 setActiveProject 里：后者在 loadProjects 之后会被自动调一次
        useStore.getState().touchProject(project.id)
        const row = rows.find((r) => r.projectId === project.id && r.attn > 0)
        if (row) {
          focusTerminal(row.focusPtyId)
          return
        }
        setActiveProject(project.id)
        const frame = useStore.getState().canvas.frames.find((f) => f.projectId === project.id)
        if (frame) focusFrame(frame.id)
        return
      }
      if (!vpEl) return
      const r = vpEl.getBoundingClientRect()
      if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom)
        return
      const existing = useStore.getState().canvas.frames.find((f) => f.projectId === project.id)
      if (existing) {
        focusFrame(existing.id)
        return
      }
      const vp = useStore.getState().canvas.viewport
      const wx = (ev.clientX - r.left - vp.x) / vp.scale
      const wy = (ev.clientY - r.top - vp.y) / vp.scale
      void addProjectFrame(project.id, wx - 60, wy - 17)
    }
    beginDrag(onMove, onUp)
  }

  // 拖文件夹 → 落到某 Frame（或落终端节点回溯其 Frame）→ 在其内新增一个空的子 Frame（嵌套）
  const startFolderDrag = (path: string, e: React.MouseEvent): void => {
    if (e.button !== 0) return
    e.preventDefault()
    const start = { x: e.clientX, y: e.clientY, started: false }
    let ghost: HTMLDivElement | null = null
    const name = path.split('/').pop() ?? path
    const clearDrop = (): void =>
      document.querySelectorAll('.cframe.drop-target').forEach((el) => el.classList.remove('drop-target'))
    const targetUnder = (ev: MouseEvent): Element | null => {
      if (ghost) ghost.style.display = 'none'
      // 不用 elementFromPoint：标记层盖在终端 / Frame 之上，会把落点全接走（见 hitTest.ts）
      const under = elementUnderPoint(ev.clientX, ev.clientY)
      if (ghost) ghost.style.display = ''
      return under
    }
    const onMove = (ev: MouseEvent): void => {
      if (!start.started) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 5) return
        start.started = true
        ghost = document.createElement('div')
        ghost.className = 'canvas-drag-ghost'
        ghost.textContent = '📁 ' + name
        document.body.appendChild(ghost)
      }
      if (ghost) {
        ghost.style.left = ev.clientX + 12 + 'px'
        ghost.style.top = ev.clientY + 10 + 'px'
      }
      clearDrop()
      const cframe = targetUnder(ev)?.closest('.cframe')
      if (cframe) cframe.classList.add('drop-target')
    }
    const onUp = (ev?: MouseEvent): void => {
      const under = start.started && ev ? targetUnder(ev) : null
      ghost?.remove()
      clearDrop()
      if (!ev || !start.started || !under) return
      const frames = useStore.getState().canvas.frames
      let frameId = (under.closest('.cframe') as HTMLElement | null)?.dataset.fid
      if (!frameId) {
        const lid = (under.closest('.pane[data-leaf-id]') as HTMLElement | null)?.dataset.leafId
        if (lid) frameId = frames.find((f) => f.nodes.some((n) => n.leafId === lid))?.id
      }
      if (!frameId) return
      addSubFrame(frameId, path, name)
    }
    beginDrag(onMove, onUp)
  }

  // 拖文件：落终端节点 → 插路径；落 Frame → 新增文件预览节点（.html → web）
  const startFileDrag = (path: string, e: React.MouseEvent): void => {
    if (e.button !== 0) return
    e.preventDefault()
    const start = { x: e.clientX, y: e.clientY, started: false }
    let ghost: HTMLDivElement | null = null
    const name = path.split('/').pop() ?? path
    const clearDrop = (): void =>
      document
        .querySelectorAll('.cframe.drop-target, .pane.drop-target')
        .forEach((el) => el.classList.remove('drop-target'))
    const targetUnder = (ev: MouseEvent): Element | null => {
      if (ghost) ghost.style.display = 'none'
      // 不用 elementFromPoint：标记层盖在终端 / Frame 之上，会把落点全接走（见 hitTest.ts）
      const under = elementUnderPoint(ev.clientX, ev.clientY)
      if (ghost) ghost.style.display = ''
      return under
    }
    const onMove = (ev: MouseEvent): void => {
      if (!start.started) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 5) return
        start.started = true
        ghost = document.createElement('div')
        ghost.className = 'canvas-drag-ghost'
        ghost.textContent = name
        document.body.appendChild(ghost)
      }
      if (ghost) {
        ghost.style.left = ev.clientX + 12 + 'px'
        ghost.style.top = ev.clientY + 10 + 'px'
      }
      clearDrop()
      const under = targetUnder(ev)
      const termPane = under?.closest('.pane[data-leaf-id]')
      const cframe = under?.closest('.cframe')
      if (termPane) termPane.classList.add('drop-target')
      else if (cframe) cframe.classList.add('drop-target')
    }
    const onUp = (ev?: MouseEvent): void => {
      const under = start.started && ev ? targetUnder(ev) : null
      ghost?.remove()
      clearDrop()
      if (!ev || !start.started || !under) return
      const termPane = under.closest('.pane[data-leaf-id]') as HTMLElement | null
      if (termPane?.dataset.leafId) {
        const leaf = useStore
          .getState()
          .tabs.flatMap((t) => collectLeaves(t.root))
          .find((l) => l.id === termPane.dataset.leafId)
        if (leaf?.pane.kind === 'terminal')
          window.api.pty.write(leaf.pane.ptyId, shellQuote(path) + ' ')
        return
      }
      const cframe = under.closest('.cframe') as HTMLElement | null
      if (cframe?.dataset.fid) {
        const frameId = cframe.dataset.fid
        const vpEl = document.querySelector('.canvas-viewport')
        const frame = useStore.getState().canvas.frames.find((f) => f.id === frameId)
        if (vpEl && frame) {
          const r = vpEl.getBoundingClientRect()
          const vp = useStore.getState().canvas.viewport
          const wx = (ev.clientX - r.left - vp.x) / vp.scale
          const wy = (ev.clientY - r.top - vp.y) / vp.scale
          // .html 两种看法都合理（渲染 / 源码），不替用户定 —— 在落点弹一下让他选。
          // 选完再落节点，所以 frameId 和坐标要先存下来
          if (isHtmlPath(path)) {
            setHtmlPick({
              x: ev.clientX,
              y: ev.clientY,
              path,
              place: (pane) => addFileNode(frameId, pane, wx - frame.x - 90, wy - frame.y - 15)
            })
          } else {
            addFileNode(frameId, paneForFile(path), wx - frame.x - 90, wy - frame.y - 15)
          }
        }
      }
    }
    beginDrag(onMove, onUp)
  }

  // 拖组件：落 Frame → 新增组件节点（needsProject 组件要求 Frame 绑定了项目）
  const startComponentDrag = (comp: CanvasComponentDef, e: React.MouseEvent): void => {
    if (e.button !== 0) return
    e.preventDefault()
    const start = { x: e.clientX, y: e.clientY, started: false }
    let ghost: HTMLDivElement | null = null
    const clearDrop = (): void =>
      document.querySelectorAll('.cframe.drop-target').forEach((el) => el.classList.remove('drop-target'))
    const targetUnder = (ev: MouseEvent): Element | null => {
      if (ghost) ghost.style.display = 'none'
      // 不用 elementFromPoint：标记层盖在终端 / Frame 之上，会把落点全接走（见 hitTest.ts）
      const under = elementUnderPoint(ev.clientX, ev.clientY)
      if (ghost) ghost.style.display = ''
      return under
    }
    const onMove = (ev: MouseEvent): void => {
      if (!start.started) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 5) return
        start.started = true
        ghost = document.createElement('div')
        ghost.className = 'canvas-drag-ghost'
        ghost.textContent = comp.name
        document.body.appendChild(ghost)
      }
      if (ghost) {
        ghost.style.left = ev.clientX + 12 + 'px'
        ghost.style.top = ev.clientY + 10 + 'px'
      }
      clearDrop()
      const cframe = targetUnder(ev)?.closest('.cframe')
      if (cframe) cframe.classList.add('drop-target')
    }
    const onUp = (ev?: MouseEvent): void => {
      const under = start.started && ev ? targetUnder(ev) : null
      ghost?.remove()
      clearDrop()
      if (!ev || !start.started || !under) return
      // 落点认 Frame，或落在终端节点上时回溯它所属的 Frame（Frame 被终端占满时也能接住）
      const frames = useStore.getState().canvas.frames
      let frameId = (under.closest('.cframe') as HTMLElement | null)?.dataset.fid
      if (!frameId) {
        const lid = (under.closest('.pane[data-leaf-id]') as HTMLElement | null)?.dataset.leafId
        if (lid) frameId = frames.find((f) => f.nodes.some((n) => n.leafId === lid))?.id
      }
      const frame = frames.find((f) => f.id === frameId)
      if (!frame) return
      if (comp.needsProject && !frame.projectId) return
      // 插到离松手鼠标点最近的空位。**换算走 dropPoint.ts 那一份** ——
      // 右键插入组件走的是同一个函数，两条路必须落在同一个地方。
      const r = document.querySelector('.canvas-viewport')?.getBoundingClientRect()
      const { px, py } = r
        ? insertPointInFrame(
            { x: ev.clientX, y: ev.clientY },
            r,
            useStore.getState().canvas.viewport,
            frame,
            comp.defaultSize.w
          )
        : { px: 0, py: 0 }
      addComponentNode(frame.id, comp.id, px, py, comp.defaultSize.w, comp.defaultSize.h)
    }
    beginDrag(onMove, onUp)
  }

  // 分区之间的分隔线：拖动调整项目区 / 组件区高度（文件区自适应剩余空间）
  const startResize = (which: 'proj' | 'comp', e: React.MouseEvent): void => {
    e.preventDefault()
    const startY = e.clientY
    const start0 = which === 'proj' ? projH : compH
    const onMove = (ev: MouseEvent): void => {
      const dy = ev.clientY - startY
      if (which === 'proj') setProjH(Math.max(60, start0 + dy))
      else setCompH(Math.max(48, start0 - dy))
    }
    beginDrag(onMove, () => {})
  }

  if (maximizedNode) return <></>
  return (
    <>
      <aside ref={motion.panel} id="canvas-resource-drawer" aria-label={tr('panels.drawer.fileInfo')}
        aria-hidden={!open} className={`canvas-drawer${open ? ' open' : ' closed'}`}>
        <div className="cd-scroll">
        <section className="cd-section" style={projOpen ? { height: projH, flex: 'none' } : undefined}>
          <div className="cd-sec-head" onClick={() => setProjOpen((v) => !v)}>
            <span className={`cd-chev${projOpen ? ' open' : ''}`}>
              <ChevronRightIcon size={12} />
            </span>
            <span className="cd-sec-title">{tr('panels.drawer.projects')}</span>
            <button
              className="cd-add"
              data-tip={tr('panels.drawer.addProjectFolder')}
              onClick={(e) => {
                e.stopPropagation()
                void addProject()
              }}
            >
              <PlusIcon size={12} />
            </button>
          </div>
          {projOpen && (
            <div className="cd-sec-body">
              {spaceGroups.map((g) => (
                <Fragment key={g.space.id}>
                  {spaces.length > 1 && (
                    <div className="cd-space-head">{spaceName(g.space)}{g.space.id === activeSpaceId ? ' · ' + tr('spaces.current') : ''}</div>
                  )}
                  {g.projects.map((p) => {
                const here = spaceOfProject(p, spaces) === activeSpaceId
                // 对话层（任务 11）：画布上有顶层 Frame 的项目才有展开箭头和对话层；没有 Frame 的行和今天一样（不为开一条历史建 Frame）
                const frame = drawerFrameOf(p.id, frames)
                const chatsOpen = !!frame && isProjectExpanded(p.id, activeProjectId, chatToggles)
                const chatsId = 'cd-chats-' + p.id
                return (
                  // pointer={false}：这里左键拖拽是「拖到画布建 Frame」，方向也往左，
                  // 两个手势抢同一个输入必然打架。这行只留触控板横滑 + 右键
                  <Fragment key={p.id}>
                  <SwipeRow
                    onRemove={(restore) => void removeProject(p.id, restore)}
                    className={`cd-proj${p.id === activeProjectId ? ' active' : ''}${projectHasAttention(p.id) ? ' breathing' : ''}${projectFrameSelected(p.id) ? ' framesel' : ''}`}
                    data-tip={p.path}
                    onMouseDown={here ? (e) => startProjectDrag(p, e) : undefined}
                    // 不在当前空间的项目：点了 = 切到它的空间，会卸掉这里画布上的插件面板——有报忙的先确认
                    onClick={here ? undefined : () => confirmCanvasLeave('space', () => useStore.getState().ensureSpaceForProject(p.id))}
                    onDoubleClick={() => {
                      useStore.getState().touchProject(p.id)
                      void openTerminal({ projectId: p.id })
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      setProjMenu({ x: e.clientX, y: e.clientY, id: p.id })
                    }}
                  >
                    {frame ? <DrawerChatsToggle projectName={p.name} open={chatsOpen} controls={chatsId}
                      onToggle={() => setChatToggles((t) => toggleProjectExpanded(t, p.id, activeProjectId))} /> : <DrawerChatsToggleSlot />}
                    <span className="cd-proj-dot" />
                    <span className="cd-proj-name">{p.name}</span>
                    {(() => {
                      const row = rows.find((r) => r.projectId === p.id)
                      if (!row) return null
                      return (
                        <span className="cd-proj-badge st">
                          <StatusIcon state={row.top} size={14} />
                          {row.count > 1 && <b>{row.count}</b>}
                        </span>
                      )
                    })()}
                  </SwipeRow>
                  {/* 每个项目行都渲染（chatsOpen 已经含 !!frame，关着时不挂内容）：项目刚有 Frame 时对话层从 0 展开出来、Frame 删了收起去，高度不硬切；
                      用 DrawerReveal（外盒自己裁切）而不是光秃秃的 MotionDisclosure：后者过渡中途内容晚于外盒，下面的行先让开、中间露出空带。
                      data 关着时交 undefined：Frame 刚删时项目仍在展开列表里，列表层算出来的是空的一份，原样交下去行会在收起第一帧就没了——
                      交 undefined，DrawerChats 收起期间接着画上一份 */}
                  <DrawerReveal open={chatsOpen} id={chatsId}>
                    <DrawerChats projectId={p.id} cwd={p.path} here={here} data={chatsOpen ? chatData[p.id] : undefined}
                      live={chatLive} briefs={chatBriefs} cardOf={roleCardOf} still={stillFaces} selected={canvasSel}
                      botLead={drawerBotLead} onOpenChat={openDrawerChat} onOpenHistory={openDrawerHistory} />
                  </DrawerReveal>
                  </Fragment>
                )
              })}
                </Fragment>
              ))}
            </div>
          )}
        </section>
        {projOpen && <div className="cd-resizer" onMouseDown={(e) => startResize('proj', e)} />}
        <section className="cd-section cd-section-grow">
          <div className="cd-sec-head" onClick={() => setFilesOpen((v) => !v)}>
            <span className={`cd-chev${filesOpen ? ' open' : ''}`}>
              <ChevronRightIcon size={12} />
            </span>
            <span className="cd-sec-title">{tr('panels.drawer.files')}</span>
            {/* 新建入口按 IDE 惯例摆在这一节的右上角：两个图标各自说清建的是什么，
                不用先点开一个菜单再选一次。
                stopPropagation 是必须的 —— 整个 cd-sec-head 挂着「折叠/展开本节」的 onClick，
                不拦住的话点新建会顺手把这一节收起来，输入框刚出现就没了。 */}
            {activeProject && (
              <span className="cd-sec-acts">
                <button
                  className="cd-sec-act"
                  data-tip={tr('panels.drawer.newFile')}
                  onClick={(e) => {
                    e.stopPropagation()
                    setFilesOpen(true)
                    setCreateReq((p) => ({ kind: 'file', nonce: (p?.nonce ?? 0) + 1 }))
                  }}
                >
                  <FilePlusIcon size={14} />
                </button>
                <button
                  className="cd-sec-act"
                  data-tip={tr('panels.drawer.newFolder')}
                  onClick={(e) => {
                    e.stopPropagation()
                    setFilesOpen(true)
                    setCreateReq((p) => ({ kind: 'dir', nonce: (p?.nonce ?? 0) + 1 }))
                  }}
                >
                  <FolderPlusIcon size={14} />
                </button>
              </span>
            )}
          </div>
          {filesOpen && !activeProject && (
            <div className="cd-empty">{tr('panels.drawer.emptyFiles')}</div>
          )}
          {filesOpen && activeProject && (
            <div
              className="cd-files"
              onMouseDown={(e) => {
                // 落在文件树的内联输入框上（重命名/新建）→ 让给输入框。
                // 不跳过的话：closest('.tree-item') 会命中它的父行，于是这里 preventDefault()
                // 掉 mousedown，输入框里就既定位不了光标也划不了选
                if ((e.target as HTMLElement).closest('input')) return
                const item = (e.target as HTMLElement).closest('.tree-item') as HTMLElement | null
                if (!item) return
                const path = item.dataset.path
                if (!path) return
                if (item.dataset.dir) startFolderDrag(path, e)
                else startFileDrag(path, e)
              }}
            >
              <FileTree
                key={activeProject.id}
                rootPath={activeProject.path}
                projectId={activeProject.id}
                refreshKey={0}
                createRequest={createReq}
                onOpenFileInfo={setInfoPath}
              />
            </div>
          )}
        </section>
        {compOpen && <div className="cd-resizer" onMouseDown={(e) => startResize('comp', e)} />}
        <section className="cd-section" style={compOpen ? { height: compH, flex: 'none' } : undefined}>
          <div className="cd-sec-head" onClick={() => setCompOpen((v) => !v)}>
            <span className={`cd-chev${compOpen ? ' open' : ''}`}>
              <ChevronRightIcon size={12} />
            </span>
            <span className="cd-sec-title">{tr('panels.drawer.components')}</span>
          </div>
          {compOpen && (
            <div className="cd-sec-body">
              {CANVAS_COMPONENTS.map((c) => (
                <div
                  key={c.id}
                  className="cd-comp"
                  data-tip={c.description ?? c.name}
                  onMouseDown={(e) => startComponentDrag(c, e)}
                >
                  <c.Icon size={13} />
                  <span className="cd-comp-name">{c.name}</span>
                  <span className="cd-comp-hint">{tr('panels.drawer.dragToCanvas')}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </aside>
    {/* 原手柄常驻且热区不变；仅固定portal的非React外框host移动。 */}
    <div ref={motion.edge} className={`cd-edge${edgeHover ? ' hot' : ''}`} data-cd-open={open ? '' : undefined}>
      <button ref={motion.anchor} type="button" className="cd-edge-guide"
        aria-label={tr('panels.drawer.fileInfo')} aria-expanded={open} aria-controls="canvas-resource-drawer"
        data-tip={tr('panels.drawer.expand')}
        onMouseEnter={() => setEdgeHover(true)} onMouseLeave={() => setEdgeHover(false)}
        onClick={(e) => { motion.prepare(e.detail === 0, true); setEdgeHover(false); setOpen(!open) }}>
        {motion.surface ? createPortal(<span ref={motion.word} className="cd-continuity-word">{tr('panels.drawer.fileInfo')}</span>, motion.surface)
          : <span className="cd-edge-label">{tr('panels.drawer.fileInfo')}</span>}
      </button>
    </div>
    {projMenu && (
      <CanvasContextMenu
        x={projMenu.x}
        y={projMenu.y}
        items={projectMenuItems(projMenu.id)}
        onClose={() => setProjMenu(null)}
      />
    )}
    {htmlPick && (
      <HtmlOpenChoice
        x={htmlPick.x}
        y={htmlPick.y}
        fileName={htmlPick.path.split('/').pop() ?? ''}
        onPick={(as) => htmlPick.place(paneForFile(htmlPick.path, as))}
        onClose={() => setHtmlPick(null)}
      />
    )}
    {/* 双击文件 → 灯箱。只读打开：抽屉是「看一眼」的地方，要改走分屏里的编辑器。
        不传 onSendToCanvas —— 落画布是拖拽的事，双击不该顺带往画布上留东西（见 FileLightbox 文件头） */}
    {infoPath && <FileLightbox filePath={infoPath} readOnly onClose={() => setInfoPath(null)} />}
    </>
  )
}
