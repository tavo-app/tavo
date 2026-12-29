// src/renderer/src/store/spacesSlice.ts
// 空间：列表（spaces.json）、当前空间（canvas.activeSpaceId）、项目归属（project.spaceId）。
// 归属与可见的判断不写在这里 —— 一律调 shared/spaces.ts。
import type { StateCreator } from 'zustand'
import type { AppState } from './types'
import { t as tr } from '../i18n.ts'
import {
  cycleSpaceId, hostTeamSpaceCount, nameProblem, resolveSpaceId, rootFrameOf, spaceContents, spaceOfProject, spaceLabel, spaceOfFrame,
  visibleFrameIds, inActiveSpace, TEAM_SPACE_HOST_LIMIT,
  type Space, type SpaceView, type TeamRole
} from '../../../shared/spaces.ts'
import {
  activeAfterMove, normalizeSpaceState, pickProjectForSpace, reorderSpaceList, switchScene,
  placeMovedFrames, fitViewportToRects, frameRect, frameIdsOfProjects, snapshotPositions, restorePositions,
  type Rect, type PositionSnapshot
} from './spaces/spaceOps.ts'
import { VP_SCALE_MIN } from './canvas/persist'
import {
  applyPeerActions, convertTeamToPlain as plainOf, planDeleteTeamSpace, planPeerSync, roomOpAllowsDelete, teamCreateOutcome,
  type PeerJoined
} from '../features/teamspace/teamSpaceOps.ts'
// 只在动作里调用（不在模块初始化时用），与 store 的循环引用无害
import { switchSpaceConfirmed } from '../features/plugins/panelBusyConfirm'

export interface SpaceToast {
  text: string
  actions: { label: string; run: () => void }[]
}

export interface SpacesSlice {
  spaces: Space[]
  lastProjectBySpace: Record<string, string>
  spaceToast: SpaceToast | null
  spacesManagerOpen: boolean
  /** 返回空间表是否真的读出来了（同时写 spacesLoadedOk） */
  loadSpaces: () => Promise<boolean>
  /** 启动时 spaces.list 成功了没有；false = 手里只是默认单空间的兜底，参与者空间对账不得落盘 */
  spacesLoadedOk: boolean
  normalizeCanvasSpaces: () => void
  setActiveSpace: (id: string) => void
  /** 团队空间待审批行的「查看」：记下要审的申请并切到该空间。批准弹窗（TeamSpaceHost）**只**读这个字段；
   *  除 reviewJoinRequest 外谁都不许把它置成非空（teamSpaceOps.test.ts 扫源码钉着） */
  teamReview: { spaceId: string; reqId: string } | null
  reviewJoinRequest: (spaceId: string, reqId: string) => void
  clearTeamReview: () => void
  /** 标题栏团队面板开给哪个空间；SpaceTitle 只在它等于当前空间时挂面板 */
  teamPopoverFor: string | null
  openTeamPopover: (spaceId: string) => void
  closeTeamPopover: () => void
  cycleActiveSpace: (dir: 1 | -1) => void
  createSpace: (name?: string, opts?: { kind?: 'team'; team?: { role: TeamRole; key?: string } }) => Promise<string | null>
  /** 新建团队空间：先建空间再建房间；room.create 失败（tunnel-off 除外）就回滚空间。
   *  内测阶段限 TEAM_SPACE_HOST_LIMIT 个（按房主角色数），超了直接拒绝、不碰任何状态 */
  createTeamSpace: (name: string) => Promise<{ ok: true; id: string; tunnelOff: boolean } | { ok: false; reason: 'name' } | { ok: false; reason: 'room'; code?: string } | { ok: false; reason: 'limit' }>
  renameSpace: (id: string, name: string) => Promise<'empty' | 'duplicate' | null>
  updateSpace: (id: string, patch: { color?: string | null; defaultView?: SpaceView | null }) => Promise<void>
  reorderSpaces: (ids: string[]) => Promise<void>
  /** 团队空间先关房（房主）/ 退出（参与者），成功或 no-room 才删；失败返回 'room' 且空间原样（onRoomError 拿到错误码）。
   *  roomDone = 房间操作已经在别处成功做过（团队面板里「退出团队」之后），这里不再做 */
  deleteSpace: (id: string, moveTo: string | null, opts?: { roomDone?: boolean; onRoomError?: (code: string | undefined) => void }) => Promise<'last' | 'target' | 'room' | null>
  /** 关闭团队之后：空间保留、变回普通空间（项目不动） */
  convertTeamToPlain: (spaceId: string) => Promise<void>
  /** 参与者在面板里「退出团队」成功后：把这个参与者空间删掉（它没有本地内容；万一有，移到别的空间）；是最后一个空间就变回普通空间 */
  dropPeerSpace: (spaceId: string) => Promise<void>
  /** 参与者空间对账（建 / 绑）。**只许两处调用**：room:joined 回调（TeamSpaceHost）与启动对账（App.tsx）；轮询永远不调。
   *  返回涉及的空间 id（用户刚加入成功时调用方据此切过去） */
  syncPeerSpaces: (joined: PeerJoined[]) => Promise<string[]>
  moveProjectsToSpace: (ids: string[], spaceId: string, opts?: { toast?: boolean; place?: boolean; restore?: PositionSnapshot }) => Promise<void>
  moveFrameToSpace: (frameId: string, spaceId: string) => Promise<void>
  ensureSpaceForProject: (projectId: string | null | undefined) => void
  ensureSpaceForFrame: (frameId: string) => void
  showSpaceToast: (t: SpaceToast) => void
  dismissSpaceToast: () => void
  setSpacesManagerOpen: (open: boolean) => void
}

export const spaceName = (s: Space): string => spaceLabel(s, tr('spaces.default'))

/** 有东西搬出了当前空间：选区清掉（别让 Delete 删到看不见的东西），最大化的节点若已不在当前空间就还原 */
function dropSceneStateOutsideSpace(get: () => AppState): void {
  const s = get()
  const m = s.maximizedNode
  if (m?.frameId && spaceOfFrame(m.frameId, s.canvas.frames, s.projects, s.spaces) !== s.canvas.activeSpaceId) s.setMaximizedNode(null)
  get().clearCanvasSel()
}

/** 一个空间里看得见的内容（可见 Frame + 自由物件）的世界坐标矩形 */
export function spaceContentRects(s: AppState, spaceId: string): Rect[] {
  const vis = visibleFrameIds(s.canvas.frames, s.projects, s.spaces, spaceId)
  const rects = s.canvas.frames.filter((f) => vis.has(f.id)).map(frameRect)
  for (const x of [...s.canvas.freeNodes, ...s.canvas.shapes, ...s.canvas.todos]) {
    if (inActiveSpace(x, s.spaces, spaceId)) rects.push({ x: x.x, y: x.y, w: x.w, h: x.h })
  }
  return rects
}

/** 画布视口的实际大小（取 DOM，同 focusCanvasNode），拿不到就用窗口 */
function viewSize(): { w: number; h: number } {
  const vp = document.querySelector('.canvas-viewport') as HTMLElement | null
  return { w: vp?.clientWidth || window.innerWidth, h: vp?.clientHeight || window.innerHeight }
}

/** 目标空间里既有的顶层 Frame id（搬家前的口径） */
function topFrameIdsIn(s: AppState, spaceId: string): string[] {
  return s.canvas.frames.filter((f) => !f.parentId && spaceOfFrame(f.id, s.canvas.frames, s.projects, s.spaces) === spaceId).map((f) => f.id)
}

export const createSpacesSlice: StateCreator<AppState, [], [], SpacesSlice> = (set, get) => {
  /** 参与者空间对账的串行队列 */
  let peerSync: Promise<unknown> = Promise.resolve()
  const saveList = async (list: Space[]): Promise<void> => {
    set({ spaces: list }) // 先本地生效，再落盘（同 saveBoardColumns）
    set({ spaces: await window.api.spaces.save(list) })
  }

  /** 切到空间并把镜头对准刚搬过去的项目 Frame（已去过的空间也要对准：它存的镜头多半不在那里） */
  const jumpToSpace = (spaceId: string, projectIds: string[]): void => {
    get().setActiveSpace(spaceId)
    const s = get()
    const fr = s.canvas.frames.find((f) => !f.parentId && f.projectId && projectIds.includes(f.projectId))
    if (!fr) return
    const vp = fitViewportToRects([frameRect(fr)], viewSize(), 60, VP_SCALE_MIN, 1)
    if (vp) get().setViewport(vp)
  }

  return {
    spaces: [{ id: 'default', name: '' }],
    lastProjectBySpace: {},
    spaceToast: null,
    spacesManagerOpen: false,
    spacesLoadedOk: false,
    teamReview: null,
    reviewJoinRequest: (spaceId, reqId) => {
      // 切走前先问报忙的插件面板；取消 = 不切也不开弹窗（同空间不问，直接开）
      switchSpaceConfirmed(spaceId, () => {
        set({ teamReview: { spaceId, reqId } })
        get().setActiveSpace(spaceId)
      })
    },
    clearTeamReview: () => set({ teamReview: null }),
    teamPopoverFor: null,
    openTeamPopover: (spaceId) => set({ teamPopoverFor: spaceId }),
    closeTeamPopover: () => set({ teamPopoverFor: null }),
    loadSpaces: async () => {
      let spaces = get().spaces
      let ok = false
      try {
        spaces = await window.api.spaces.list()
        ok = true
      } catch (e) {
        // 读表失败不能让启动停掉（外层 catch 会跳过 loadCanvas，整会话不再落盘）：沿用默认单空间。
        // spacesLoadedOk=false：参与者空间对账据此不落盘，免得把 [默认, 参与者…] 写回、盖掉真实的空间表
        console.warn('[spaces] 读取空间列表失败，使用默认空间', e)
      }
      set({ spaces, spacesLoadedOk: ok })
      // 一次性迁移：老项目没有 spaceId → 写成第一个空间，之后不存在「隐式归属」。
      // 恢复中的窗口没有写权限（recoveryAdmission），失败就留到下次正常启动再迁。
      const missing = get().projects.filter((p) => !p.spaceId).map((p) => p.id)
      if (missing.length) {
        try {
          set({ projects: await window.api.projects.setSpace(missing, spaces[0].id) })
        } catch (e) {
          console.warn('[spaces] 项目归属迁移未完成，下次启动重试', e)
        }
      }
      return ok
    },

    normalizeCanvasSpaces: () => {
      const s = get()
      const r = normalizeSpaceState({
        canvas: s.canvas,
        projects: s.projects,
        spaces: s.spaces,
        activeProjectId: s.activeProjectId,
        lastProjectBySpace: s.lastProjectBySpace
      })
      if (r.canvas !== s.canvas) set({ canvas: r.canvas })
      if (r.activeProjectId !== s.activeProjectId) get().setActiveProject(r.activeProjectId)
    },

    setActiveSpace: (id) => {
      const s = get()
      if (!s.spaces.some((x) => x.id === id) || s.canvas.activeSpaceId === id) return
      // 有节点最大化时先还原：最大化的那个节点在旧空间，切过去它会悬空
      if (s.maximizedNode) s.setMaximizedNode(null)
      const last = s.activeProjectId
        ? { ...s.lastProjectBySpace, [s.canvas.activeSpaceId]: s.activeProjectId }
        : s.lastProjectBySpace
      const nextProject = pickProjectForSpace(s.projects, s.spaces, id, s.activeProjectId, last)
      const scene = switchScene(s.canvas, id)
      // 没去过的空间没有存过镜头：原点那一屏多半是空的，直接把它的内容装进视口
      if (!s.canvas.spaceViewports[id]) {
        const fit = fitViewportToRects(spaceContentRects(s, id), viewSize(), 60, VP_SCALE_MIN, 1)
        if (fit) scene.viewport = fit
      }
      set({ canvas: scene, lastProjectBySpace: last })
      // 清掉选区：别让 Delete 删到看不见的东西
      get().clearCanvasSel()
      if (nextProject !== s.activeProjectId) get().setActiveProject(nextProject)
      const view = s.spaces.find((x) => x.id === id)?.defaultView
      if (view && view !== get().viewMode) get().setViewMode(view)
    },

    cycleActiveSpace: (dir) => {
      const s = get()
      if (s.spaces.length < 2) return
      get().setActiveSpace(cycleSpaceId(s.spaces, s.canvas.activeSpaceId, dir))
    },

    createSpace: async (name, opts) => {
      const s = get()
      let finalName = (name ?? '').trim()
      if (name === undefined) {
        // 没给名字（右键「新建空间…」）：取第一个不撞名的「新空间 N」
        let n = s.spaces.length
        do finalName = tr('spaces.newName', { n: n++ })
        while (nameProblem(s.spaces, null, finalName))
      }
      if (nameProblem(s.spaces, null, finalName)) return null
      const id = await window.api.spaces.newId()
      await saveList([...get().spaces, { id, name: finalName, ...(opts?.kind ? { kind: opts.kind } : {}), ...(opts?.team ? { team: opts.team } : {}) }])
      return id
    },

    createTeamSpace: async (name) => {
      if (hostTeamSpaceCount(get().spaces) >= TEAM_SPACE_HOST_LIMIT) return { ok: false, reason: 'limit' }
      const id = await get().createSpace(name, { kind: 'team', team: { role: 'host' } })
      if (!id) return { ok: false, reason: 'name' }
      let res: { ok: boolean; error?: string } | null = null
      try { res = await window.api.room.create(id, name.trim()) } catch { res = null }
      const out = teamCreateOutcome(res)
      if (out !== 'rollback') return { ok: true, id, tunnelOff: out === 'tunnel-off' }
      // 回滚走正常删除路径：先 room.close（多半是 no-room，放行），再删空间。刚建的空间没有内容，不需要去处
      try { await get().deleteSpace(id, null) } catch (e) { console.warn('[spaces] 回滚团队空间失败', e) }
      return { ok: false, reason: 'room', code: res?.error }
    },

    renameSpace: async (id, name) => {
      const problem = nameProblem(get().spaces, id, name)
      if (problem) return problem
      await saveList(get().spaces.map((x) => (x.id === id ? { ...x, name: name.trim() } : x)))
      return null
    },

    updateSpace: async (id, patch) => {
      await saveList(
        get().spaces.map((x) => {
          if (x.id !== id) return x
          const next: Space = { ...x }
          if (patch.color !== undefined) {
            if (patch.color) next.color = patch.color
            else delete next.color
          }
          if (patch.defaultView !== undefined) {
            if (patch.defaultView) next.defaultView = patch.defaultView
            else delete next.defaultView
          }
          return next
        })
      )
    },

    reorderSpaces: async (ids) => {
      await saveList(reorderSpaceList(get().spaces, ids))
    },

    deleteSpace: async (id, moveTo, opts) => {
      const s0 = get()
      if (s0.spaces.length <= 1) return 'last'
      const check = (st: AppState): 'target' | null => {
        // 没写 spaceId 的孤儿 Frame / 自由物件按 resolveSpaceId 归第一个空间 —— 删第一个空间时它们也要搬走
        const c = spaceContents(id, { projects: st.projects, frames: st.canvas.frames, free: [...st.canvas.freeNodes, ...st.canvas.shapes, ...st.canvas.todos] }, st.spaces)
        const needTarget = c.projectIds.length > 0 || c.orphanIds.length > 0 || c.freeCount > 0
        return needTarget && (!moveTo || moveTo === id || !st.spaces.some((x) => x.id === moveTo)) ? 'target' : null
      }
      // 先做不产生副作用的检查，再动房间：别出现「房间关了、空间却因为没选去处删不掉」
      if (check(s0)) return 'target'
      // 团队空间：先关房 / 退出，成功（或本来就没有房间 no-room）才删；失败空间原样不动（Review Focus 3）
      const plan = opts?.roomDone ? null : planDeleteTeamSpace(s0.spaces.find((x) => x.id === id))
      if (plan) {
        let res: { ok: boolean; error?: string } | null = null
        try { res = plan.call === 'close' ? await window.api.room.close(plan.arg) : await window.api.room.leave(plan.arg) } catch { res = null }
        if (!roomOpAllowsDelete(res)) { opts?.onRoomError?.(res?.error); return 'room' }
      }
      // 等房间那一步的工夫里状态可能变了：按最新的再算一遍
      const s = get()
      if (s.spaces.length <= 1) return 'last'
      if (!s.spaces.some((x) => x.id === id)) return null
      if (check(s)) return 'target'
      const { projectIds: inside, orphanIds } = spaceContents(
        id,
        { projects: s.projects, frames: s.canvas.frames, free: [...s.canvas.freeNodes, ...s.canvas.shapes, ...s.canvas.todos] },
        s.spaces
      )
      const target = moveTo ?? s.spaces.find((x) => x.id !== id)!.id
      if (inside.length) set({ projects: await window.api.projects.setSpace(inside, target) })
      // 画布上挂在这个空间的孤儿 Frame / 自由物件一并搬走
      set((st) => {
        const re = <T extends { spaceId?: string }>(xs: T[]): T[] => xs.map((x) => (resolveSpaceId(x.spaceId, s.spaces) === id ? { ...x, spaceId: target } : x))
        const orphan = new Set(orphanIds)
        const frames = st.canvas.frames.map((f) => (orphan.has(f.id) ? { ...f, spaceId: target } : f))
        return { canvas: { ...st.canvas, frames, freeNodes: re(st.canvas.freeNodes), shapes: re(st.canvas.shapes), todos: re(st.canvas.todos) } }
      })
      if (get().canvas.activeSpaceId === id) get().setActiveSpace(target)
      if (get().teamPopoverFor === id) set({ teamPopoverFor: null })
      if (get().teamReview?.spaceId === id) set({ teamReview: null })
      await saveList(get().spaces.filter((x) => x.id !== id))
      return null
    },

    convertTeamToPlain: async (spaceId) => {
      if (!get().spaces.some((x) => x.id === spaceId && x.kind === 'team')) return
      if (get().teamPopoverFor === spaceId) set({ teamPopoverFor: null })
      if (get().teamReview?.spaceId === spaceId) set({ teamReview: null })
      await saveList(get().spaces.map((x) => (x.id === spaceId ? plainOf(x) : x)))
    },

    dropPeerSpace: async (spaceId) => {
      const s = get()
      const target = s.spaces.find((x) => x.id !== spaceId)?.id ?? null
      const r = await get().deleteSpace(spaceId, target, { roomDone: true })
      // 只剩这一个空间删不了：至少别再顶着一个退掉了的团队
      if (r === 'last') await get().convertTeamToPlain(spaceId)
    },

    syncPeerSpaces: (joined) => {
      // 串行：room:joined 与启动对账可能前后脚到，别各自算一遍建出两个空间
      const run = async (): Promise<string[]> => {
        const plan = planPeerSync(get().spaces, joined, get().spacesLoadedOk, { fallbackName: tr('teamspace.peerSpaceName') })
        if ('skip' in plan) {
          console.warn('[spaces] 空间表启动时没读出来，跳过参与者空间对账（不落盘，下次正常启动再对）')
          return []
        }
        const acts = plan.actions
        if (!acts.length) {
          // 已绑定、无事可做：照样把对应空间报回去（用户刚加入时调用方要切过去）
          return joined.map((j) => get().spaces.find((x) => x.id === j.spaceId || (x.team?.role === 'peer' && x.team.key === j.tunnelId))?.id).filter((x): x is string => !!x)
        }
        const newIds: string[] = []
        for (const a of acts) if ('create' in a) newIds.push(await window.api.spaces.newId())
        const r = applyPeerActions(get().spaces, acts, newIds)
        if (newIds.length) await saveList(r.spaces)
        for (const b of r.binds) {
          try { await window.api.room.bindSpace(b.tunnelId, b.spaceId) } catch (e) { console.warn('[spaces] 绑定团队空间失败，下次启动再对账', e) }
        }
        return r.binds.map((b) => b.spaceId)
      }
      const p = peerSync.then(run, run)
      peerSync = p.catch(() => [])
      return p
    },

    moveProjectsToSpace: async (ids, spaceId, opts) => {
      const leftBefore = (): boolean => {
        const n = get()
        return n.projects.some((p) => ids.includes(p.id) && spaceOfProject(p, n.spaces) === n.canvas.activeSpaceId)
      }
      const movedOut = leftBefore() && resolveSpaceId(spaceId, get().spaces) !== get().canvas.activeSpaceId
      const s = get()
      if (!ids.length || !s.spaces.some((x) => x.id === spaceId)) return
      const before = new Map(s.projects.filter((p) => ids.includes(p.id)).map((p) => [p.id, p.spaceId]))
      // 先本地改：拖动时卡片要立刻落到新泳道
      // 搬进已有内容的空间：Frame 落到那边内容的右侧，别压在原坐标上（原坐标在目标空间多半在视口外）
      const targetId = resolveSpaceId(spaceId, s.spaces)
      const movedRoots = s.canvas.frames
        .filter((f) => !f.parentId && f.projectId && ids.includes(f.projectId) && spaceOfFrame(f.id, s.canvas.frames, s.projects, s.spaces) !== targetId)
        .map((f) => f.id)
      const originals = snapshotPositions(s.canvas.frames, frameIdsOfProjects(s.canvas.frames, ids))
      const placed = movedRoots.length && opts?.place !== false ? placeMovedFrames(s.canvas.frames, movedRoots, topFrameIdsIn(s, targetId)) : s.canvas.frames
      set({
        projects: s.projects.map((p) => (ids.includes(p.id) ? { ...p, spaceId } : p)),
        ...(placed !== s.canvas.frames ? { canvas: { ...s.canvas, frames: placed } } : {})
      })
      set({ projects: await window.api.projects.setSpace(ids, spaceId) })
      if (opts?.restore) {
        // 撤销：Frame 坐标原样还回去（不是重新排到右侧）
        set((st) => {
          const frames = restorePositions(st.canvas.frames, opts.restore!)
          return frames === st.canvas.frames ? st : { canvas: { ...st.canvas, frames } }
        })
      }
      if (movedOut) dropSceneStateOutsideSpace(get)
      // 选中项跟着当前空间走：把当前项目移走后，选中换成当前空间里剩下的（可能没有）
      {
        const n = get()
        const next = activeAfterMove(n.projects, n.spaces, n.canvas.activeSpaceId, n.activeProjectId, n.lastProjectBySpace)
        if (next !== n.activeProjectId) n.setActiveProject(next)
      }
      if (opts?.toast === false) return
      const target = get().spaces.find((x) => x.id === spaceId)!
      const name = ids.length === 1 ? (s.projects.find((p) => p.id === ids[0])?.name ?? '') : ''
      get().showSpaceToast({
        text: ids.length === 1
          ? tr('spaces.toast.moved', { name, space: spaceName(target) })
          : tr('spaces.toast.movedN', { n: ids.length, space: spaceName(target) }),
        actions: [
          { label: tr('spaces.toast.jump'), run: () => jumpToSpace(spaceId, ids) },
          {
            label: tr('spaces.toast.undo'),
            run: () => {
              // 按原空间分组撤回（多选时可能来自不同空间）
              const groups = new Map<string, string[]>()
              for (const [pid, sid] of before) {
                const back = resolveSpaceId(sid, get().spaces)
                groups.set(back, [...(groups.get(back) ?? []), pid])
              }
              for (const [sid, pids] of groups) void get().moveProjectsToSpace(pids, sid, { toast: false, place: false, restore: originals })
            }
          }
        ]
      })
    },

    moveFrameToSpace: async (frameId, spaceId) => {
      const s = get()
      const root = rootFrameOf(s.canvas.frames, frameId)
      if (!root) return
      if (root.projectId && s.projects.some((p) => p.id === root.projectId)) {
        await get().moveProjectsToSpace([root.projectId], spaceId)
        return
      }
      const wasHere = spaceOfFrame(root.id, s.canvas.frames, s.projects, s.spaces) === s.canvas.activeSpaceId
      const placed = placeMovedFrames(s.canvas.frames, [root.id], topFrameIdsIn(s, resolveSpaceId(spaceId, s.spaces)))
      set((st) => ({
        canvas: { ...st.canvas, frames: placed.map((f) => (f.id === root.id ? { ...f, spaceId } : f)) }
      }))
      if (wasHere && resolveSpaceId(spaceId, s.spaces) !== s.canvas.activeSpaceId) dropSceneStateOutsideSpace(get)
    },

    ensureSpaceForProject: (projectId) => {
      if (!projectId) return
      const s = get()
      const p = s.projects.find((x) => x.id === projectId)
      if (!p) return
      const sid = resolveSpaceId(p.spaceId, s.spaces)
      if (sid !== s.canvas.activeSpaceId) get().setActiveSpace(sid)
    },

    ensureSpaceForFrame: (frameId) => {
      const s = get()
      if (!s.canvas.frames.some((f) => f.id === frameId)) return
      const sid = spaceOfFrame(frameId, s.canvas.frames, s.projects, s.spaces)
      if (sid !== s.canvas.activeSpaceId) get().setActiveSpace(sid)
    },

    showSpaceToast: (toast) => set({ spaceToast: toast }),
    dismissSpaceToast: () => set({ spaceToast: null }),
    setSpacesManagerOpen: (open) => set({ spacesManagerOpen: open })
  }
}
