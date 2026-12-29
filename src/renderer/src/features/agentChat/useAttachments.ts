import type { RetainedState } from '../../runtime/retainedState.ts'
// src/renderer/src/features/agentChat/useAttachments.ts
// 对话输入框的「附件」共用逻辑：拖入 / 粘贴 / 回形针选择 / 带入画布快照。**任何文件都收**。
// （原先的 terminal/usePastedImages.ts 只收图片、拼接散在 7 处；终端输入框 P0 仍用它，P1 才切过来。）
//
// 规矩（每条背后都踩过坑，继承自 usePastedImages）：
//  · 路径、暂存、凭证拒收全在主进程（attachments:stage）；这里只给「真实路径」或「字节」，不替主进程做任何安全判断
//  · 缩略图不能用 URL.createObjectURL —— 页面是 file:// 加载的，blob URL 的 origin 是 null，<img> 加载会静默失败
//    （complete=true 但 naturalWidth=0，看着就是一块空白）。只能缩小后转 data URL
//  · 状态只存可 JSON 序列化的字段（renderer 恢复状态拒 function、≤16MiB）
//  · 关掉面板时把「还没发出去」的暂存副本删掉；已经发出去的不能删（agent 还要读），恢复传输中也不删
//  · 每个条目自己带着暂存 key（Attachment.key）：release / touch 按条目的 key 走，不按输入框「此刻」的 key——
//    草稿期间 key 变了（节点摘挂、接上旧对话）也不会留下没人管的孤儿
import { useEffect, useId, useRef, useState } from 'react'
import { useRecoveryState } from '../../runtime/useRecoveryState'
import { recoveryRegistry, recoveryTransferring } from '../../runtime/rendererRecovery'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { track } from '../notify/track'
import { ATTACH_LIMITS, limitReason, type Attachment, type AttachmentOrigin } from '../../../../shared/attachments.ts'
import type { AdoptPlan } from './chipPaste.ts'
import type { StageErrorCode, StageItem } from '../../../../shared/attachmentsIpc.ts'

const THUMB_PX = 96

/** 缩成小图再转 data URL（理由见文件头） */
async function thumbnail(f: File): Promise<string> {
  const bmp = await createImageBitmap(f)
  const s = Math.min(1, THUMB_PX / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(bmp.width * s))
  c.height = Math.max(1, Math.round(bmp.height * s))
  c.getContext('2d')?.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close()
  return c.toDataURL('image/png')
}

/** 输入框里的一个附件：主进程认可的 Attachment ＋ 缩略图（只有图片有，data URL，只为界面预览） */
export interface AttachmentItem extends Attachment {
  thumb?: string
}

export interface UseAttachmentsOptions {
  retainedState?: RetainedState
  /** 暂存 key：**画布节点 id**（`nodeRef.split('|')[1] || leafId`）。不是 chatId（点「新对话」会变）、
   *  不是 leafId（每次重启都重新生成）；分屏模式没有画布节点时退回 leafId——那种视图本来就不跨重启 */
  attachKey: string
  /** 会话的真实 cwd（worktree 会话的 cwd 不是项目根）：在它里面的文件原地引用，不拷 */
  cwd: string
  /** 恢复状态的 key（同原来 usePastedImages 的 recoveryKey 用法） */
  recoveryKey?: string
  /** 新加进输入框的条目（拖入 / 粘贴 / 回形针 / 画布快照；**不含**发送失败 / 草稿恢复放回的）：图片的 `@图片N` 引用靠它在光标处插入（imageRefs.ts） */
  onAdded?: (added: AttachmentItem[]) => void
}

export interface Attachments {
  items: AttachmentItem[]
  /** 有文件正在复制：发送键要禁用 */
  busy: boolean
  /** 一闪而过的错误（role=alert） */
  err: string | null
  /** 刚加了什么（role=status 播报，几秒后清） */
  announce: string | null
  take: (files: File[], origin?: AttachmentOrigin) => Promise<void>
  /** 已经在盘上的文件（从项目文件树拖进来）：直接按路径暂存，不绕 File / pathFor。能不能收仍由主进程判 */
  takePaths: (paths: readonly string[], origin?: AttachmentOrigin) => Promise<void>
  /** 粘贴带源数据：把别的对话里的附件带进来。**不触发 onAdded**（正文里的引用已经由粘贴放好）。
   *  settle 与条目入列同一批执行，入参与 list 一一对应、没搬过来的是 null；它的返回值就是本函数的返回值 */
  adopt: <T>(list: readonly AdoptPlan[], settle: (items: (AttachmentItem | null)[]) => T) => Promise<T>
  /** 回形针：打开系统文件选择器 */
  pick: () => void
  remove: (id: string) => void
  takeSnapshotIn: () => Promise<void>
  /** 会话的真实 cwd 变了（worktree 在发送时才建好）：原地引用的条目按新 cwd 重判，在新 cwd 之外的改成暂存副本。
   *  返回换完之后的整张清单；任何一个失败（已报错）返回 null，调用方中止发送、芯片原样留着 */
  rebase: (cwd: string, current?: () => boolean, onRebased?: (before: readonly AttachmentItem[], after: readonly AttachmentItem[]) => void) => Promise<AttachmentItem[] | null>
  /** 发送时先调它：标记**这次真正发出去的**条目（卸载不删、保留期续一次），然后再 clear()。**不删文件** */
  markSent: (sent: readonly AttachmentItem[]) => void
  /** 发送失败 / 未投递恢复：把芯片放回（按 id 去重）。默认同时撤销「发出去了」的标记——这条消息确实没送到，用户删芯片时副本可以一起删。
   *  `keepSent`：未投递卡片的「放回输入框」用——同一批文件可能已经被后来的一次发送成功投递了（那张卡的按钮一直在），
   *  这时撤销标记会让 × / 关节点把**已投递消息引用的副本**删掉；不撤销的代价只是没送到的那份副本多留到保留期结束 */
  restore: (list: readonly AttachmentItem[], opts?: { keepSent?: boolean }) => void
  clear: () => void
  /** 报一条错（比如发送键被拷贝中拦住） */
  flash: (message: string) => void
}

/** 字典键必须是字面量（t() 的参数类型是键的联合），所以错误码 / 限额原因各写一张全键名的表，不拼模板串。
 *  `satisfies Record<StageErrorCode, string>`：主进程新增错误码时这里编译不过，不会漏 */
const ERR_TEXT = {
  'credential-dir': 'chat.attach.err.credential',
  'credential-file': 'chat.attach.err.credential',
  'private-key': 'chat.attach.err.credential',
  'app-data': 'chat.attach.err.credential',
  'bad-key': 'chat.attach.err.io',
  'bad-request': 'chat.attach.err.io',
  'not-found': 'chat.attach.err.notFound',
  'is-dir': 'chat.attach.err.isDir',
  'not-file': 'chat.attach.err.notFile',
  'too-big': 'chat.attach.err.fileTooBig',
  empty: 'chat.attach.err.empty',
  'no-space': 'chat.attach.err.noSpace',
  io: 'chat.attach.err.io'
} as const satisfies Record<StageErrorCode, string>
const LIMIT_TEXT = {
  tooMany: 'chat.attach.err.tooMany',
  fileTooBig: 'chat.attach.err.fileTooBig',
  totalTooBig: 'chat.attach.err.totalTooBig'
} as const

export function useAttachments({ retainedState, attachKey, cwd, recoveryKey, onAdded }: UseAttachmentsOptions): Attachments {
  const tr = useT()
  const onAddedRef = useRef(onAdded)
  onAddedRef.current = onAdded
  const localId = useId()
  const key = 'attach:' + (recoveryKey ?? localId)
  const pendingWrites = useRef(0)
  const [busyCount, setBusyCount] = useState(0)
  useEffect(
    () => recoveryRegistry.register('pending:' + key, { ready: () => pendingWrites.current === 0, flush: async () => pendingWrites.current === 0 }),
    [key]
  )
  const [items, setStoredItems] = useRecoveryState<AttachmentItem[]>(key, [], retainedState)
  const itemsRef = useRef<AttachmentItem[]>([])
  itemsRef.current = items
  // Cleanup/rebase ownership must see a removal immediately, not one React render later.
  const setItems = (next: AttachmentItem[] | ((items: AttachmentItem[]) => AttachmentItem[])): void => {
    const value = typeof next === 'function' ? next(itemsRef.current) : next
    itemsRef.current = value
    setStoredItems(value)
  }
  const [sentList, setSentList] = useRecoveryState<string[]>('sent:' + key, [], retainedState)
  const sent = useRef(new Set<string>(sentList))
  sent.current = new Set(sentList)
  const keyRef = useRef(attachKey)
  keyRef.current = attachKey
  const cwdRef = useRef(cwd)
  cwdRef.current = cwd
  const [err, setErr] = useState<string | null>(null)
  const [announce, setAnnounce] = useState<string | null>(null)
  const lastSnapshot = useStore((s) => s.lastSnapshot)
  const setLastSnapshot = useStore((s) => s.setLastSnapshot)

  /** 按条目自己的 key 分组（条目没有 key 的老数据退回输入框此刻的 key） */
  const byKey = (list: readonly AttachmentItem[]): Map<string, string[]> => {
    const groups = new Map<string, string[]>()
    for (const a of list) groups.set(a.key ?? keyRef.current, [...(groups.get(a.key ?? keyRef.current) ?? []), a.id])
    return groups
  }

  // 卸载时清掉「还没发出去」的暂存副本。用 ref 是因为清理函数只在卸载时跑一次，闭包里的 items 会停在初值
  useEffect(
    () => {
      let released = false
      const release = (): void => {
        if (released || recoveryTransferring()) return
        released = true
        const doomed = itemsRef.current.filter((a) => a.staged && !sent.current.has(a.id))
        for (const [k, ids] of byKey(doomed)) void window.api.attachments.release(k, ids)
      }
      const off = retainedState?.onDispose(key, release)
      return () => { if (retainedState?.keep()) return; off?.(); release() }
    },
    [retainedState]
  )

  const flash = (message: string): void => {
    setErr(message)
    window.setTimeout(() => setErr((cur) => (cur === message ? null : cur)), 3200)
  }
  const say = (message: string): void => {
    setAnnounce(message)
    window.setTimeout(() => setAnnounce((cur) => (cur === message ? null : cur)), 3200)
  }
  const track0 = async <T,>(fn: () => Promise<T>): Promise<T> => {
    pendingWrites.current++
    setBusyCount((n) => n + 1)
    recoveryRegistry.changed()
    try {
      return await fn()
    } finally {
      pendingWrites.current--
      setBusyCount((n) => n - 1)
      recoveryRegistry.changed()
    }
  }

  const takeImpl = async (files: File[], origin: AttachmentOrigin): Promise<void> => {
    // ① 渲染层只做「立刻能判断的」限额预检；真正的安全判断（凭证、符号链接、路径逃逸）都在主进程
    const wanted: { file: File; item: StageItem }[] = []
    const sizes: { size: number }[] = [...itemsRef.current]
    for (const f of files) {
      const reason = limitReason(sizes, f.size)
      if (reason) {
        flash(tr(LIMIT_TEXT[reason], { name: f.name, max: ATTACH_LIMITS.maxFiles }))
        continue
      }
      const real = window.api.attachments.pathFor(f)
      if (real) wanted.push({ file: f, item: { path: real } })
      else if (f.type.startsWith('image/')) {
        // 剪贴板里的裸位图 / 网页里拖出来的图：没有路径，字节交给主进程暂存
        const name = f.name || `paste-${Date.now()}.${(f.type.split('/')[1] || 'png').toLowerCase()}`
        wanted.push({ file: f, item: { name, bytes: new Uint8Array(await f.arrayBuffer()) } })
      } else {
        flash(tr('chat.attach.err.noPath', { name: f.name }))
        continue
      }
      sizes.push({ size: f.size })
    }
    if (!wanted.length) return
    // ② 交给主进程
    const res = await window.api.attachments.stage({
      key: keyRef.current,
      cwd: cwdRef.current,
      origin,
      items: wanted.map((w) => w.item)
    })
    if (res.results.length !== wanted.length) {
      flash(tr('chat.attach.err.io', { name: '' }))
      return
    }
    // ③ 成功的变成芯片（图片再做缩略图），失败的各报各的错
    const added: AttachmentItem[] = []
    for (let i = 0; i < wanted.length; i++) {
      const r = res.results[i]
      if (!r.ok) {
        flash(tr(ERR_TEXT[r.code], { name: r.name, max: ATTACH_LIMITS.maxFiles }))
        continue
      }
      let thumb: string | undefined
      if (r.attachment.kind === 'image') {
        try {
          thumb = await thumbnail(wanted[i].file)
        } catch {
          /* 读不出缩略图不影响送达，芯片退回图标 */
        }
      }
      added.push({ ...r.attachment, ...(thumb ? { thumb } : {}) })
      // 统计口是个封闭的白名单（main/diagnostics/telemetry.ts 也有一道），不为附件新增事件名：只沿用图片那个
      if (r.attachment.kind === 'image') track('image')
    }
    if (added.length) {
      setItems((v) => [...v, ...added])
      onAddedRef.current?.(added)
      say(tr('chat.attach.added', { name: added.map((a) => a.name).join(tr('chat.slash.listSep')) }))
    }
  }

  /** 按路径暂存（文件树拖入）。与 takeImpl 的区别只有两点：没有 File 所以不做渲染层的大小预检（主进程照判 too-big），
   *  图片缩略图改从盘上读（readImageFile），不是从 File 里切。其余判据、错误码、芯片生成完全共用一条路。 */
  const takePathsImpl = async (paths: readonly string[], origin: AttachmentOrigin): Promise<void> => {
    const room = ATTACH_LIMITS.maxFiles - itemsRef.current.length
    if (room <= 0) { flash(tr(LIMIT_TEXT.tooMany, { name: '', max: ATTACH_LIMITS.maxFiles })); return }
    const wanted = [...paths].slice(0, room)
    if (wanted.length < paths.length) flash(tr(LIMIT_TEXT.tooMany, { name: '', max: ATTACH_LIMITS.maxFiles }))
    const res = await window.api.attachments.stage({
      key: keyRef.current, cwd: cwdRef.current, origin, items: wanted.map((path) => ({ path }))
    })
    if (res.results.length !== wanted.length) { flash(tr('chat.attach.err.io', { name: '' })); return }
    const added: AttachmentItem[] = []
    for (const r of res.results) {
      if (!r.ok) { flash(tr(ERR_TEXT[r.code], { name: r.name, max: ATTACH_LIMITS.maxFiles })); continue }
      let thumb: string | undefined
      if (r.attachment.kind === 'image') {
        const url = await window.api.fs.readImageFile(r.attachment.path).catch(() => ({ ok: false }) as const)
        if (url.ok) thumb = url.dataUrl
      }
      added.push({ ...r.attachment, ...(thumb ? { thumb } : {}) })
      if (r.attachment.kind === 'image') track('image')
    }
    if (added.length) {
      setItems((v) => [...v, ...added])
      onAddedRef.current?.(added)
      say(tr('chat.attach.added', { name: added.map((x) => x.name).join(tr('chat.slash.listSep')) }))
    }
  }

  const takePaths = async (paths: readonly string[], origin: AttachmentOrigin = 'drop'): Promise<void> => {
    if (!paths.length || recoveryTransferring()) return
    try { await track0(() => takePathsImpl(paths, origin)) }
    catch { flash(tr('chat.attach.err.io', { name: '' })) }
  }

  const take = async (files: File[], origin: AttachmentOrigin = 'drop'): Promise<void> => {
    if (!files.length || recoveryTransferring()) return
    try {
      await track0(() => takeImpl(files, origin))
    } catch {
      flash(tr('chat.attach.err.io', { name: files[0]?.name ?? '' }))
    }
  }

  const adopt = async <T,>(list: readonly AdoptPlan[], settle: (items: (AttachmentItem | null)[]) => T): Promise<T> => {
    const nothing = (): T => settle(list.map(() => null))
    if (!list.length || recoveryTransferring()) return nothing()
    try {
      return await track0(async () => {
        const res = await window.api.attachments.adopt({ key: keyRef.current, cwd: cwdRef.current, items: list.map((a) => ({ path: a.path, ...(a.srcPath ? { srcPath: a.srcPath } : {}) })) })
        const out: (AttachmentItem | null)[] = []
        for (let i = 0; i < list.length; i++) {
          const r = res.results[i]
          if (!r?.ok) {
            if (!r || r.code === 'not-found') flash(tr('chat.paste.fileGone', { name: list[i].name }))
            else flash(tr(ERR_TEXT[r.code], { name: list[i].name, max: ATTACH_LIMITS.maxFiles }))
            out.push(null)
            continue
          }
          let thumb: string | undefined
          if (r.attachment.kind === 'image') {
            const url = await window.api.fs.readImageFile(r.attachment.path).catch(() => ({ ok: false }) as const)
            if (url.ok) thumb = url.dataUrl
          }
          out.push({ ...r.attachment, ...(thumb ? { thumb } : {}) })
        }
        const added = out.filter((a): a is AttachmentItem => !!a)
        if (added.length) {
          setItems((v) => [...v, ...added])
          say(tr('chat.attach.added', { name: added.map((x) => x.name).join(tr('chat.slash.listSep')) }))
        }
        return settle(out)
      })
    } catch {
      flash(tr('chat.attach.err.io', { name: list[0]?.name ?? '' }))
      return nothing()
    }
  }

  const pick = (): void => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.onchange = () => {
      const picked = [...(input.files ?? [])]
      if (picked.length) void take(picked, 'picker')
    }
    input.click()
  }

  const remove = (id: string): void => {
    const gone = itemsRef.current.find((a) => a.id === id)
    if (gone?.staged && !sent.current.has(gone.id)) void window.api.attachments.release(gone.key ?? keyRef.current, [gone.id])
    setItems((v) => v.filter((a) => a.id !== id))
  }

  const takeSnapshotIn = async (): Promise<void> => {
    if (!lastSnapshot) return
    // 快照文件在项目目录里、不归输入框管：不是暂存副本（staged 不设），删芯片时绝不碰它
    const url = await window.api.fs.readImageFile(lastSnapshot.path)
    const name = lastSnapshot.path.split(/[\\/]/).pop() ?? 'snapshot.png'
    const snap: AttachmentItem = { id: `snap-${Date.now().toString(36)}`, key: keyRef.current, path: lastSnapshot.path, name, size: 0, kind: 'image', origin: 'snapshot', ...(url.ok ? { thumb: url.dataUrl } : {}) }
    setItems((v) => [...v, snap])
    onAddedRef.current?.([snap])
    setLastSnapshot(null) // 已经带进去了，不用再浮着
  }

  const rebase = (newCwd: string, current?: () => boolean, onRebased?: (before: readonly AttachmentItem[], after: readonly AttachmentItem[]) => void): Promise<AttachmentItem[] | null> =>
    track0(async () => {
      if (current && !current()) return null
      const originalItems = itemsRef.current
      const inPlace = originalItems.filter((a) => !a.staged)
      if (!inPlace.length) return itemsRef.current
      try {
        // 全部原地引用的条目交给主进程按新 cwd 重判：仍在新 cwd 里的原样返回（不拷），在外面的拷成暂存副本。
        // 不在渲染层做路径前缀比较——macOS 的 /var → /private/var 这类别名只有主进程的 realpath 对得上
        const res = await window.api.attachments.stage({ key: keyRef.current, cwd: newCwd, origin: 'drop', items: inPlace.map((a) => ({ path: a.path })) })
        if (current && (!current() || itemsRef.current !== originalItems)) {
          // Only new staging products of this request. Never release prior draft/history items.
          const created = res.results.flatMap(r => r.ok && r.attachment.staged && !originalItems.some(a => a.id === r.attachment.id) ? [r.attachment] : [])
          for (const [k, ids] of byKey(created)) void window.api.attachments.release(k, ids)
          return null
        }
        if (res.results.length !== inPlace.length) throw new Error('mismatch')
        const next = new Map<string, AttachmentItem>()
        let failed = false
        res.results.forEach((r, i) => {
          if (!r.ok) {
            failed = true
            flash(tr(ERR_TEXT[r.code], { name: r.name, max: ATTACH_LIMITS.maxFiles }))
            return
          }
          const old = inPlace[i]
          next.set(old.id, { ...r.attachment, origin: old.origin, ...(old.thumb ? { thumb: old.thumb } : {}) })
        })
        if (failed) return null
        const merged = itemsRef.current.map((a) => next.get(a.id) ?? a)
        onRebased?.(originalItems, merged)
        itemsRef.current = merged
        setItems(merged)
        return merged
      } catch {
        flash(tr('chat.attach.err.io', { name: inPlace[0]?.name ?? '' }))
        return null
      }
    })

  const markSent = (list: readonly AttachmentItem[]): void => {
    const staged = list.filter((a) => a.staged)
    if (!staged.length) return
    // ref 立刻同步：它平时在渲染时才从 sentList 重算，而「标记」和「卸载」可能落在同一批更新里——
    // 等不到重渲染，卸载清理就会把刚发出去的暂存副本当成「没发」删掉
    sent.current = new Set([...sent.current, ...staged.map((a) => a.id)])
    setSentList((v) => [...new Set([...v, ...staged.map((a) => a.id)])])
    for (const [k, ids] of byKey(staged)) void window.api.attachments.touch(k, ids)
  }

  const restore = (list: readonly AttachmentItem[], opts?: { keepSent?: boolean }): void => {
    if (!list.length) return
    if (!opts?.keepSent) {
      const ids = new Set(list.map((a) => a.id))
      sent.current = new Set([...sent.current].filter((id) => !ids.has(id)))
      setSentList((v) => v.filter((id) => !ids.has(id)))
    }
    setItems((v) => [...v, ...list.filter((a) => !v.some((x) => x.id === a.id))])
  }

  return {
    items,
    busy: busyCount > 0,
    err,
    announce,
    take,
    takePaths,
    adopt,
    pick,
    remove,
    takeSnapshotIn,
    rebase,
    markSent,
    restore,
    clear: () => setItems([]),
    flash
  }
}
