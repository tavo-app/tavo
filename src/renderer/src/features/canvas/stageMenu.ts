import { t as tr } from '../../i18n.ts'
import { isPinned, setPinned } from '../status/pinsStore'
import { pinIdOf } from '../status/pinsModel'
import { boardMoveMenu } from '../board/moveMenu'
import { frameSpaceMenu } from '../spaces/moveMenu.ts'
import { projectIdOfFrame } from '../../store/canvasSlice'
// 画布右键菜单：按右键落点（终端面板 / 文件节点 / 图形 / Frame / 空白）算出菜单项。
//
// 从 CanvasStage 里搬出来的。它够格独立是因为**数据全部从 useStore.getState() 现取**，
// 不依赖组件的任何渲染态——编辑态与插件选择器由回调交回 CanvasStage。
// 留在 937 行的组件里时，这 70 行夹在一堆手势 effect 中间，
// 想加一个菜单项得先分清哪些变量是闭包捕获的、哪些是当场读的。
import { useStore } from '../../store'
import { chatCloseNeedsConfirm } from '../../store/closePolicy.ts'
import { showFrameBotEntry } from '../projectBot/entry'
import { legacyModeSwitch } from '../projectBot/collaborationRoute'
import { boardInMenu } from '../team/crewMenu'
import { openProjectBoard } from '../team/openProjectBoard'
import { teamModeOf } from './teamMode'
import { frameProjectState } from './frameProjectState'
import { frameProjectNoticeItems } from './FrameProjectNotice'
import type { CanvasFrame } from '../../store/canvas/types'
import { liveMaximizedNode } from '../../store/canvas/selectors'
import { collectLeaves } from '../../layout'
import type { CanvasMenuItem } from '../../ui/CanvasContextMenu'
import { boardColumnsNow, statusOfFrame } from './frameStatus'
import { menuOwnerOf } from './menuOwnership'
import { insertPointInFrame } from './dropPoint'
import { CANVAS_COMPONENTS } from './components/registry'
import { confirmPanelInterrupt, pluginPanelNodeOf, toggleFrameCollapseConfirmed } from '../plugins/panelBusyConfirm'
import { groupTargets } from './groupDrag.ts'
import { deleteSelection, duplicateSelection, focusSelection } from './selectionActions.ts'
import { collectChatCatalog, snapshotFromStore } from '../assistant/chatCatalog'
import { publishMenuItem } from '../teamspace/cards/publishTargets'
import { openComposer } from '../teamspace/cards/composerStore'
import { mentionLabelsOf } from '../../../../shared/assistantMention.ts'
import { pushMention } from '../assistant/mentionInbox'
import { setAssistantTab } from '../assistant/assistantUi'
import { getRoomStatusSnapshot } from '../teamspace/roomStatusStore.ts'
import { noteMenuItemState, perspectiveOf } from '../teamspace/cards/cardsModel.ts'
import { startNoteDraft } from '../teamspace/cards/noteDraftStore.ts'

/** 「关闭终端」这一项。只有直接右键终端时才给 —— 理由见下面 shapeEl 分支的注释。 */
function closeTerminalItem(leafId: string): CanvasMenuItem {
  return {
    label: tr('canvas.menu.closeTerminal'),
    danger: true,
    onClick: () => {
      const close = (): void => {
        // 现取：确认框可能挂了一会儿，期间节点 / 标签页都可能已经变了
        const st = useStore.getState()
        let fid = ''
        let nid = ''
        for (const f of st.canvas.frames) {
          const n = f.nodes.find((x) => x.leafId === leafId)
          if (n) {
            fid = f.id
            nid = n.id
            break
          }
        }
        if (fid && nid) st.removeNode(fid, nid)
        const tab = st.tabs.find((tb) => collectLeaves(tb.root).some((l) => l.id === leafId))
        if (tab) st.closeLeaf(tab.id, leafId)
      }
      // 聊过的 AI 对话先问一句（判据与文案同 closeLeafSafely，见 store/closePolicy.ts）
      const st = useStore.getState()
      const leaf = st.tabs.flatMap((tb) => collectLeaves(tb.root)).find((l) => l.id === leafId)
      if (leaf && chatCloseNeedsConfirm(leaf.pane)) {
        st.requestConfirm({
          message: tr('misc.pane.closeChat'),
          confirmLabel: tr('misc.pane.closeChatGo'),
          danger: true,
          onConfirm: close
        })
        return
      }
      close()
    }
  }
}

export interface StageMenuDeps {
  openPlugins: (frameId: string, x: number, y: number) => void
  /** 便签进入编辑态 */
  setEditingSticky: (id: string) => void
  /** Frame 标题进入改名态 */
  setEditingFrame: (id: string) => void
  /** 算「新建便签」落点的世界坐标要用它 */
  viewportEl: HTMLElement | null
}

/** 右键落点对应的选中 key（`n:` / `p:` / `s:`）；落在别的东西上（Frame、空白、待办）返回 ''。 */
function selKeyOfTarget(
  st: ReturnType<typeof useStore.getState>,
  paneEl: HTMLElement | null,
  nodeEl: HTMLElement | null,
  shapeEl: HTMLElement | null
): string {
  if (paneEl?.dataset.leafId) {
    for (const f of st.canvas.frames) {
      const n = f.nodes.find((x) => x.leafId === paneEl.dataset.leafId)
      if (n) return 'n:' + f.id + ':' + n.id
    }
    return ''
  }
  if (nodeEl?.dataset.nodeId) return nodeEl.dataset.frameId ? 'n:' + nodeEl.dataset.frameId + ':' + nodeEl.dataset.nodeId : 'p:' + nodeEl.dataset.nodeId
  if (shapeEl?.dataset.sid) return 's:' + shapeEl.dataset.sid
  return ''
}

/** AI 对话节点右键：「在助理里提到」——打开助理面板（标签先放进待插入通道，输入框挂载后取走）。不是用户自己开的对话（团队 / 定时 / 助理）不出这一项 */
function mentionInAssistantItems(leafId: string): CanvasMenuItem[] {
  const untitled = (n: number): string => tr('assistant.mention.untitled', { n })
  const catalog = (): ReturnType<typeof collectChatCatalog> => collectChatCatalog(snapshotFromStore(useStore.getState(), { asks: {}, lastAt: {} }, untitled))
  const chat = catalog().chats.find((c) => c.leafId === leafId)
  if (!chat) return []
  return [{
    label: tr('canvas.menu.mentionInAssistant'),
    onClick: () => {
      const label = mentionLabelsOf(catalog().chats).get(chat.nodeId)
      if (label) pushMention(label)
      useStore.getState().openRightPanel('assistant', 'user')
      setAssistantTab('chat')
    }
  }]
}

/** 终端 / AI 对话右键：「标为待办 / 取消待办」——挂进状态面板底栏上方的待办小条（记画布节点 id，跨重启保留；空闲的对话也能标） */
function pinTodoItems(leafId: string): CanvasMenuItem[] {
  const id = pinIdOf(leafId, useStore.getState().canvas.frames)
  const on = isPinned(id)
  return [{ label: tr(on ? 'status.pin.remove' : 'status.pin.add'), onClick: () => setPinned(id, !on) }]
}

/** AI 对话节点右键：「发布到团队…」——把这段对话的摘要发到某个团队空间（我能发布的团队空间 0 个不出、1 个直达、多个出子菜单） */
function publishToTeamItems(leafId: string): CanvasMenuItem[] {
  const s = useStore.getState()
  const chat = collectChatCatalog(snapshotFromStore(s, { asks: {}, lastAt: {} }, (n) => tr('assistant.mention.untitled', { n }))).chats.find((c) => c.leafId === leafId)
  if (!chat) return []
  const it = publishMenuItem(s.spaces, getRoomStatusSnapshot(), (spaceId) => openComposer({ spaceId, kind: 'chat', preset: { chatLeafId: leafId } }))
  return it ? [it] : []
}

/** Frame 右键的协作两项。看板什么时候出见 boardInMenu（分屏的项目右键同一个条件）；开关见 legacyModeSwitch */
function crewItems(fid: string): CanvasMenuItem[] {
  const s = useStore.getState()
  const pid = projectIdOfFrame(s.canvas.frames, fid)
  const path = s.projects.find((p) => p.id === pid)?.path
  if (!path) return []
  const on = teamModeOf(s.canvas.frames, fid)
  const sw = legacyModeSwitch(on)
  return [
    ...(boardInMenu(s.canvas.frames, fid, path) ? [{ label: tr('chat.workbar.boardTitle'), testId: 'frame-menu-board', onClick: () => openProjectBoard({ cwd: path, frameId: fid }) }] : []),
    ...(sw ? [{ label: tr(on ? 'canvas.menu.teamOff' : 'canvas.menu.teamOn'), tip: tr(on ? 'canvas.menu.teamOffTip' : 'canvas.menu.teamOnTip'), testId: 'frame-menu-team-mode', onClick: () => useStore.getState().toggleTeamMode(fid, !on) }] : [])
  ]
}

/** 返回 null = 右键落在画布之外，不该弹我们的菜单 */
export function stageMenuItems(e: MouseEvent, deps: StageMenuDeps): CanvasMenuItem[] | null {
  const t = e.target as HTMLElement
  // ── 右键归谁：画布层，还是压在它上面的那一层 ───────────────────────
  //
  // **这几条判定搬去 menuOwnership.ts 了**（2026-08-30），理由是它们
  // 在这里一条测试都盖不到 —— 这个函数要 useStore 和一堆 DOM，
  // node --test 加载不了。而它的坏法是静默的：漏掉一个选择器，
  // 右键照样弹一个菜单，只是弹错了那个（用户在登录面板上右键弹出
  // 「关闭终端」就是这么来的）。抽出去之后只依赖一个 closest，拿假节点就能测。
  //
  // 最大化那条要先拿 store 算：liveMaximizedNode 而不是直接读 maximizedNode ——
  // 它指的节点可能已经被关掉了（理由见 store/canvas/selectors.ts）。
  const owner = menuOwnerOf(t, liveMaximizedNode(useStore.getState()) !== null)
  if (owner !== 'canvas') return null

  const { setEditingSticky, setEditingFrame, viewportEl } = deps
  const st = useStore.getState()

  const paneEl = t.closest('.pane[data-leaf-id]') as HTMLElement | null
  const nodeEl = t.closest('.cfile-node[data-node-id]') as HTMLElement | null
  const shapeEl = t.closest('.cshape[data-sid]') as HTMLElement | null
  const boardEl = t.closest('.ctodo-board[data-tid]') as HTMLElement | null
  const frameEl = t.closest('.cframe') as HTMLElement | null
  let items: CanvasMenuItem[]
  // ── 多选统一菜单（2026-10-13）：右键落在已选中的模块上、且选中了不止一个 → 菜单对着整个选中集合，不是只对着点中的这个。
  // 先于下面各分支判：终端 / 文件节点 / 图形原本各有各的单项菜单，多选时该让位。
  const hitKey = selKeyOfTarget(st, paneEl, nodeEl, shapeEl)
  const groupN = (() => { const g = groupTargets(st.canvasSel); return g.nodes.length + g.free.length + g.shapes.length })()
  if (hitKey && groupN > 1 && st.canvasSel.includes(hitKey)) {
    const sel = [...st.canvasSel]
    return [
      { label: tr('canvas.menu.selTitle', { n: groupN }), disabled: true, onClick: () => {} },
      { sep: true, label: '', onClick: () => {} },
      { label: tr('canvas.menu.duplicateSel', { n: groupN }), kbd: '⌘D', onClick: () => duplicateSelection(sel) },
      { label: tr('canvas.menu.focusSel'), kbd: 'F', onClick: () => focusSelection(sel, viewportEl) },
      { sep: true, label: '', onClick: () => {} },
      { label: tr('canvas.menu.deleteSel', { n: groupN }), danger: true, onClick: () => { deleteSelection(sel) } }
    ]
  }
  if (paneEl?.dataset.leafId) {
    items = [...pinTodoItems(paneEl.dataset.leafId), ...mentionInAssistantItems(paneEl.dataset.leafId), ...publishToTeamItems(paneEl.dataset.leafId), closeTerminalItem(paneEl.dataset.leafId)]
  } else if (nodeEl?.dataset.nodeId && nodeEl.dataset.frameId) {
    const fid = nodeEl.dataset.frameId
    const nid = nodeEl.dataset.nodeId
    const node = st.canvas.frames.find((f) => f.id === fid)?.nodes.find((n) => n.id === nid)
    items = [
      ...(node && !node.leafId
        ? [{ label: tr('canvas.menu.duplicate'), kbd: '⌘D', onClick: () => st.duplicateNode(fid, nid) }]
        : []),
      // 插件面板节点：面板说自己还在忙就先确认（删掉会卸载 iframe、打断它；panelBusyConfirm，2026-10-19）
      { label: tr('canvas.menu.deleteNode'), danger: true, onClick: () => {
        const p = pluginPanelNodeOf(st.canvas.frames, fid, nid)
        if (p) confirmPanelInterrupt(p.key, p.name, 'close', tr, () => st.removeNode(fid, nid))
        else st.removeNode(fid, nid)
      } }
    ]
  } else if (nodeEl?.dataset.nodeId) {
    // 有 data-node-id 但没有 data-frame-id → 自由节点（知识库拖出来的，不属于任何 Frame）
    const nid = nodeEl.dataset.nodeId
    items = [
      { label: tr('canvas.menu.duplicate'), kbd: '⌘D', onClick: () => st.duplicateFreeNode(nid) },
      { label: tr('canvas.menu.deleteNode'), danger: true, onClick: () => st.removeFreeNode(nid) }
    ]
  } else if (shapeEl?.dataset.sid) {
    const sid = shapeEl.dataset.sid
    const shape = st.canvas.shapes.find((s2) => s2.id === sid)
    // 这里**只给标记自己的项**。曾经试过「底下要是终端就把『关闭终端』也带上」，
    // 理由是标记罩住的那块区域右键全归标记、用户得先挪开标记才够得着那个终端。
    // 但那样等于「右键 A 却能删掉 B」——菜单里所有 danger 项的动作对象都是你刚右键的那个东西，
    // 只有它例外；而标记的设计初衷就是盖住底下的东西，用户很可能根本不知道便签下面压着终端。
    // 何况 closeLeaf 不走 closeLeafSafely 那层「终端还在跑」的确认，秒关且无提示。
    // 够不着那个终端时，挪开标记或点终端没被盖住的部分即可，代价远小于误触。
    items = [
      ...(shape?.type === 'sticky' ? [{ label: tr('canvas.menu.edit'), onClick: () => setEditingSticky(sid) }] : []),
      { label: tr('canvas.common.delete'), danger: true, onClick: () => st.removeShape(sid) }
    ]
  } else if (boardEl?.dataset.tid) {
    // 待办清单模块自己的右键项。同 shapeEl 分支的取舍：右键落在待办清单上只给它自己的操作，
    // 不管底下压没压着终端——道理见上面 shapeEl 分支那段注释。
    const tid = boardEl.dataset.tid
    items = [{ label: tr('canvas.menu.deleteTodo'), danger: true, onClick: () => st.removeTodoBoard(tid) }]
  } else if (frameEl?.dataset.fid) {
    const fid = frameEl.dataset.fid
    const frame = st.canvas.frames.find((f) => f.id === fid)
    const cur = statusOfFrame(st.canvas.frames, st.projects, fid)
    // 一级只放「这一条是干什么的」，具体选项收进二级。
    // **状态那一组原来是平铺的** —— 列多了（状态是用户自己建的列）
    // 一级菜单会被它撑成一长条，而「重命名 / 折叠 / 删除」这些反而被挤到看不见。
    items = [
      {
        label: tr('canvas.menu.plugins'),
        disabled: !frame || !(frame.folderPath ?? st.projects.find((p) => p.id === frame.projectId)?.path),
        hint: !frame || !(frame.folderPath ?? st.projects.find((p) => p.id === frame.projectId)?.path) ? tr('canvas.menu.needFolder') : undefined,
        onClick: () => deps.openPlugins(fid, e.clientX, e.clientY)
      },
      { label: tr('canvas.menu.rename'), onClick: () => setEditingFrame(fid) },
      { label: frame?.collapsed ? tr('canvas.stage.expand') : tr('canvas.stage.collapse'), onClick: () => toggleFrameCollapseConfirmed(fid) },
      { sep: true, label: '', onClick: () => {} },
      {
        // 跟标题栏右上角那排是同一组动作。收进右键是因为**折叠着的时候
        // 那排按钮是藏起来的**，右键成了唯一入口
        label: tr('canvas.menu.new'),
        onClick: () => {},
        sub: [
          { label: tr('canvas.menu.aiChat'), onClick: () => void st.addAgentNode(fid, { manualRoleChoice: true }) },
          { label: tr('teamUi.bot.newBot'), disabled: !st.projects.some(p=>p.id===projectIdOfFrame(st.canvas.frames,fid)), onClick: () => showFrameBotEntry(fid) },
          { label: tr('canvas.menu.terminal'), onClick: () => void st.addTerminalNode(fid) },
          { label: tr('canvas.menu.browser'), onClick: () => st.addBrowserNode(fid) }
        ]
      },
      {
        label: tr('canvas.menu.components'),
        onClick: () => {},
        sub: [
          // 组件**从注册表来，不另抄一份清单** —— 注册表的契约是
          // 「新增组件只改 registry.tsx 一个文件」，抄一份这里必然漏掉新组件。
          ...CANVAS_COMPONENTS.map((c) => {
            const blocked = !!c.needsProject && !frame?.projectId
            return {
              label: c.name,
              // 需要项目却没绑：**置灰并说明为什么**，而不是让它点了没反应
              // （抽屉那条路是"拖进去被静默拒绝"，那个坏法这里不要重复）
              disabled: blocked,
              ...(blocked ? { hint: tr('canvas.menu.needProject') } : {}),
              onClick: () => {
                // 状态在点的那一刻现取：菜单开着的时候画布还能被滚动/缩放
                const now = useStore.getState()
                const f = now.canvas.frames.find((x) => x.id === fid)
                const r = viewportEl?.getBoundingClientRect()
                if (!f || !r) return
                const { px, py } = insertPointInFrame(
                  { x: e.clientX, y: e.clientY },
                  r,
                  now.canvas.viewport,
                  f,
                  c.defaultSize.w
                )
                now.addComponentNode(fid, c.id, px, py, c.defaultSize.w, c.defaultSize.h)
              }
            }
          })
        ]
      },
      {...boardMoveMenu(boardColumnsNow(),cur,(status)=>{
        const now=useStore.getState()
        if(status!==null&&!now.boardColumns.some(c=>c.id===status))return
        now.setFrameStatus(fid,status)
      }),disabled:!projectIdOfFrame(st.canvas.frames,fid)},
      frameSpaceMenu(fid),
      ...crewItems(fid),
      // 项目已移除 / 找不到文件夹时，标题栏小标点开的那几个动作在这里也有一份（折叠着 / 窄到看不清小标时用）
      ...(() => {
        const acts = frameProjectNoticeItems(frameProjectState(frame ?? ({ id: fid } as CanvasFrame), st.projects, st.missingProjectIds), fid, frame?.projectId)
        return acts.length ? [{ sep: true, label: '', onClick: () => {} } as CanvasMenuItem, ...acts] : []
      })(),
      { sep: true, label: '', onClick: () => {} },
      { label: tr('canvas.menu.deleteFrame'), danger: true, quietDanger: true, onClick: () => void st.requestRemoveFrame(fid) }
    ]
  } else {
    const r = viewportEl?.getBoundingClientRect()
    const cur = st.canvas.viewport
    const wx = r ? (e.clientX - r.left - cur.x) / cur.scale : 0
    const wy = r ? (e.clientY - r.top - cur.y) / cur.scale : 0
    items = [
      {
        label: tr('canvas.menu.newNote'),
        onClick: () => st.addShape({ type: 'sticky', x: wx, y: wy, w: 190, h: 96, text: tr('canvas.stage.stickyPlaceholder') })
      },
      {
        label: tr('canvas.menu.newTodo'),
        onClick: () => st.addTodoBoard(wx, wy)
      }
    ]
    // 团队空间：空白处右键放一张便签（草稿卡落在点击点，世界坐标沿用上面已按视口矩形算好的 wx / wy）
    const noteState = noteMenuItemState(perspectiveOf(st.canvas.activeSpaceId, getRoomStatusSnapshot()))
    if (noteState !== 'hidden') {
      items = [
        {
          label: tr('teamCards.menu.dropNote'),
          disabled: noteState === 'disabled',
          ...(noteState === 'disabled' ? { hint: tr('teamCards.offlineShort') } : {}),
          onClick: () => startNoteDraft(st.canvas.activeSpaceId, { x: wx, y: wy }, { x: e.clientX, y: e.clientY })
        },
        ...items
      ]
    }
  }
  return items
}
