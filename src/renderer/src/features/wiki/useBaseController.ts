// 当前标签（一个知识库）的全部状态与动作：轮询补全进度、权限 / 严格只读 / 更新索引 / 暂停 / 取消 / 打开 Obsidian / 断开。
// 从原来的 WikiBaseRow 抽出来（行已换成标签条 + 设置弹窗，见 WikiBaseTabs.tsx / WikiBaseSettings.tsx）；
// 动作仍是一次 IPC，渲染层不自己改库记录。切换标签（base.id 变）时本地状态全部清掉，以主进程那份为准。
import { useCallback, useEffect, useRef, useState } from 'react'
import type { JobStatus, WikiBasePerm, WikiBaseView, WikiRebuildIndexResult } from '../../../../shared/wikiBases.ts'
import { createPoller, menuAvail, reasonKey, rowState, stopNotice, type Msg } from './wikiBasesModel.ts'

/** 只在补全跑着、且面板开着时轮询 indexStatus；卸载即停。空闲时一次都不发 */
function useIndexPoll(id: string, want: boolean, onStatus: (s: JobStatus) => void, onSettled: (s: JobStatus) => void): void {
  const cb = useRef({ onStatus, onSettled })
  cb.current = { onStatus, onSettled }
  const poller = useRef<ReturnType<typeof createPoller> | null>(null)
  useEffect(() => {
    if (!id) return
    const p = createPoller({
      fetch: () => window.api.wiki.indexStatus(id),
      onStatus: (s) => cb.current.onStatus(s),
      onSettled: (s) => cb.current.onSettled(s),
      setTimer: (fn, ms) => window.setTimeout(fn, ms),
      clearTimer: (h) => window.clearTimeout(h as number)
    })
    poller.current = p
    return () => { p.stop(); poller.current = null }
  }, [id])
  useEffect(() => { poller.current?.sync(want && !!id) }, [want, id])
}

/** 一个会自己消失的值（提示 4 秒、删除确认 3.5 秒；ms 为 0 = 不自动消失） */
function useFlash<T>(ms: number): [T | null, (v: T | null) => void] {
  const [v, setV] = useState<T | null>(null)
  useEffect(() => {
    if (v === null || ms <= 0) return
    const t = window.setTimeout(() => setV(null), ms)
    return () => window.clearTimeout(t)
  }, [v, ms])
  return [v, setV]
}

export interface BaseNote { msg: Msg; sticky: boolean }

export function useBaseController(base: WikiBaseView | null, o: {
  /** 抽屉开着：只有这时才轮询 */
  active: boolean
  isDefault: boolean
  /** 改了连接表 / 索引之后：列表重读、抽屉刷新（文件树会重挂） */
  onChanged(): void
  /** 只重读列表（补全跑完、暂停 / 取消、严格开关）：不惊动下面的文件树 */
  onRefresh(): void
}) {
  const id = base?.id ?? ''
  const [live, setLive] = useState<JobStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [quote, setQuote] = useState(false)
  const [rebuilt, setRebuilt] = useState<Extract<WikiRebuildIndexResult, { ok: true }> | null>(null)
  const [noteV, setNoteV] = useFlash<BaseNote>(4000)
  // 「Obsidian 里还没打开过这个库」那句话长，且要照着做：不自己消失，点「知道了」才收
  const [sticky, setSticky] = useState<Msg | null>(null)
  const [confirmRemove, setConfirmRemove] = useFlash<number>(3500)
  /** 默认本地库切「只读」要再点一次（它会停掉收件箱整理 / 归档 / 日志）；切回「可改」不用确认 */
  const [confirmRo, setConfirmRo] = useFlash<number>(4000)

  // 换了一个库：本地状态全清
  useEffect(() => {
    setLive(null); setBusy(false); setQuote(false); setRebuilt(null); setNoteV(null); setSticky(null); setConfirmRemove(null); setConfirmRo(null)
  }, [id, setNoteV, setConfirmRemove, setConfirmRo])

  // 列表重读过（主进程那份更新了）就丢掉轮询缓存，以主进程为准
  const stamp = base ? `${base.indexStatus.state}:${base.indexStatus.done}:${base.indexStatus.total}` : ''
  useEffect(() => { setLive(null); setRebuilt(null) }, [stamp])

  const s: JobStatus | null = base ? (live ?? base.indexStatus) : null
  const running = s?.state === 'running'
  useIndexPoll(id, o.active && !!running, (st) => { setLive(st); setRebuilt(null) }, () => o.onRefresh())

  const note: BaseNote | null = sticky ? { msg: sticky, sticky: true } : noteV
  const setNote = useCallback((m: Msg | null): void => {
    if (!m) { setNoteV(null); setSticky(null); return }
    if (m.key === 'wikiBases.reason.obsidianNotOpened') setSticky(m)
    else setNoteV({ msg: m, sticky: false })
  }, [setNoteV])

  const call = async <R extends { ok: boolean; reason?: string }>(fn: () => Promise<R>, after?: (r: R) => void): Promise<void> => {
    setBusy(true)
    try {
      const r = await fn()
      if (!r.ok) setNote({ key: reasonKey(r.reason ?? 'other') })
      else after?.(r)
    } catch {
      setNote({ key: 'wikiBases.reason.other' })
    } finally {
      setBusy(false)
    }
  }
  const refreshStatus = async (): Promise<void> => { if (id) setLive(await window.api.wiki.indexStatus(id).catch(() => null)) }

  if (!base || !s) return null

  const setPerm = (perm: WikiBasePerm): void => {
    if (perm === base.perm || busy) return
    if (perm === 'read' && o.isDefault && base.kind === 'local') {
      if (confirmRo === null) { setConfirmRo(Date.now()); return }
      if (Date.now() - confirmRo < 300) return // 双击太快不算第二次确认（同「断开」）
    }
    setConfirmRo(null)
    void call(() => window.api.wiki.updateBase(base.id, { perm }), () => o.onChanged())
  }
  const setStrict = (strict: boolean): void => { void call(() => window.api.wiki.updateBase(base.id, { strict }), () => o.onRefresh()) }
  const rebuild = (): void => {
    void call(() => window.api.wiki.rebuildIndex(base.id), (r) => {
      setRebuilt(r as Extract<WikiRebuildIndexResult, { ok: true }>)
      // 默认本地库重建可能补出库根 index.md，下面的文件树要重挂；别的库只重读列表
      if (o.isDefault) o.onChanged()
      else o.onRefresh()
    })
  }
  const openObsidian = (): void => { void call(() => window.api.wiki.openInObsidian(base.id)) }
  const pause = (): void => { void window.api.wiki.indexPause(base.id).then(refreshStatus, () => setNote({ key: 'wikiBases.reason.other' })) }
  const cancel = (): void => { void window.api.wiki.indexCancel(base.id).then(async () => { await refreshStatus(); o.onRefresh() }, () => setNote({ key: 'wikiBases.reason.other' })) }
  /** 断开连接：第一次点只变成「再点一次」；返回 true = 这次真的发出去了（调用处据此关弹窗） */
  const remove = (): boolean => {
    if (confirmRemove === null) { setConfirmRemove(Date.now()); return false }
    if (Date.now() - confirmRemove < 300) return false // 双击太快不算第二次确认
    setConfirmRemove(null)
    void call(() => window.api.wiki.removeBase(base.id), () => o.onChanged())
    return true
  }
  const rename = async (name: string, description: string): Promise<{ ok: true } | { ok: false; reason: string }> => {
    const r = await window.api.wiki.updateBase(base.id, { name, description }).catch(() => ({ ok: false as const, reason: 'other' }))
    if (r.ok) o.onChanged()
    return r.ok ? { ok: true } : { ok: false, reason: r.reason }
  }

  return {
    base, s, live, running, busy, quote, setQuote, rebuilt, note, setNote, confirmRemove, confirmRo,
    rs: rowState(base, live), can: menuAvail(base, live), stop: stopNotice(s),
    setPerm, setStrict, rebuild, openObsidian, pause, cancel, remove, rename, refreshStatus
  }
}

export type BaseController = NonNullable<ReturnType<typeof useBaseController>>
