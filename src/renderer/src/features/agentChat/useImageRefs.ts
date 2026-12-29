import type { RetainedState } from '../../runtime/retainedState.ts'
// src/renderer/src/features/agentChat/useImageRefs.ts
// 输入框里图片的 `@图片N` 引用（规则见 imageRefs.ts）：对话里的输入框（ChatToolbar）与空态首条消息的输入框（AgentChatView）共用。
// 序号表和草稿文字 / 附件条目一起放进恢复状态（useRecoveryState）：重载后正文里的 `@图片N` 还对得上图。
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useRecoveryState } from '../../runtime/useRecoveryState'
import { useT } from '../../i18n.ts'
import { assignRefs, imageRefsOf, nextRefNumber, NO_IMAGE_REFS, pruneRefs, refChips, stripRef, type ImageRef, type ImageRefMap, type RefItem } from './imageRefs.ts'
import { imageRefNames, unboundImageNumbers } from '../../../../shared/refTokens.ts'
import type { DictChip } from './chips.ts'
import { userInitiatedAdd } from './composerCaret.ts'

export interface ImageRefs {
  /** 序号表（附件 id → 序号）：发送前快照一份，失败 / 取消排队放回时 restore */
  map: ImageRefMap
  /** 输入框里现有图片的引用清单（给 `@` 候选和引用芯片渲染用） */
  refs: ImageRef[]
  /** 发送时的对照表条目：交给 expandChips 的第四个参数 */
  chips: DictChip[]
  /** 给 useAttachments 的 onAdded：新加的图片分序号，并让调用方在光标处插入 `@图片N` */
  onAdded: (added: readonly RefItem[]) => void
  /** 删一张图时同步删正文里的引用：返回新的正文 */
  stripFrom: (text: string, id: string) => string
  /** 这张图的引用名（`图片1`）；没有序号的（非图片 / 还没分配）返回 undefined。给附件芯片显示序号、点击插入用 */
  labelOf: (id: string) => string | undefined
  /** 放回（发送失败 / 取消排队）：把序号表并回去 */
  restore: (map: ImageRefMap | undefined) => void
  /** 给还没进来的图预占序号（粘贴带源数据：文字先落、图随后到）：避开已绑定的和正文里写着的 */
  reserve: (count: number, text: string) => number[]
  /** 预占的没用上（图没搬过来）：还回去 */
  release: (ns: readonly number[]) => void
  /** 这张图就用这个序号（reserve 给的），不再插引用 */
  bind: (pairs: readonly { id: string; n: number }[]) => void
  /** 第 n 张图在当前界面语言里的引用名 */
  nameOf: (n: number) => string
}

export function useImageRefs(opts: { retainedState?: RetainedState; recoveryKey: string; items: readonly RefItem[]; insertRefs: (labels: string[], opts: { focus: boolean }) => void; /** 此刻输入框里的文字：新图的序号要避开里面没有图的旧序号 */ text: () => string }): ImageRefs {
  const tr = useT()
  const label = useCallback((n: number): string => tr('chat.attach.imageRef', { n }), [tr])
  const [map, setMap] = useRecoveryState<ImageRefMap>('imgrefs:' + opts.recoveryKey, NO_IMAGE_REFS, opts.retainedState)
  const mapRef = useRef(map)
  mapRef.current = map
  const insertRef = useRef(opts.insertRefs)
  insertRef.current = opts.insertRefs
  const textRef = useRef(opts.text)
  textRef.current = opts.text
  /** 预占了、图还没到的序号 */
  const held = useRef(new Set<number>())
  const labelRef = useRef(label)
  labelRef.current = label

  // 附件被删 / 发送后清空：序号跟着收掉（对象没变时 pruneRefs 返回原对象，不会多渲染）
  const ids = opts.items.map((a) => a.id).join('\u0000')
  useEffect(() => {
    setMap((cur: ImageRefMap) => pruneRefs(cur, opts.items.map((a) => a.id)))
  }, [ids]) // eslint-disable-line react-hooks/exhaustive-deps

  const onAdded = useCallback((added: readonly RefItem[]): void => {
    const images = added.filter((a) => a.kind === 'image')
    if (!images.length) return
    const reserved = unboundImageNumbers(textRef.current(), new Set(Object.values(mapRef.current)))
    for (const n of held.current) reserved.add(n)
    const r = assignRefs(mapRef.current, images.map((a) => a.id), reserved)
    if (!r.fresh.length) return
    mapRef.current = r.map
    setMap(r.map)
    insertRef.current(r.fresh.map((f) => labelRef.current(f.n)), { focus: userInitiatedAdd(images) })
  }, [setMap])

  const refs = useMemo(() => imageRefsOf(opts.items, map, label), [opts.items, map, label])
  const chips = useMemo(() => refChips(refs), [refs])
  const stripFrom = useCallback((text: string, id: string): string => {
    const n = mapRef.current[id]
    return n === undefined ? text : stripRef(text, [labelRef.current(n), ...imageRefNames(n)])
  }, [])
  const restore = useCallback((m: ImageRefMap | undefined): void => {
    if (!m) return
    const next = { ...mapRef.current, ...m }
    mapRef.current = next
    setMap(next)
  }, [setMap])
  const labelOf = useCallback((id: string): string | undefined => (map[id] === undefined ? undefined : label(map[id])), [map, label])
  const reserve = useCallback((count: number, text: string): number[] => {
    const bound = new Set(Object.values(mapRef.current))
    const taken = unboundImageNumbers(text, bound)
    for (const n of held.current) taken.add(n)
    const out: number[] = []
    let m: Record<string, number> = { ...mapRef.current }
    for (let i = 0; i < count; i++) {
      const n = nextRefNumber(m, taken)
      m = { ...m, ['held:' + n]: n }
      held.current.add(n)
      out.push(n)
    }
    return out
  }, [])
  const release = useCallback((ns: readonly number[]): void => { for (const n of ns) held.current.delete(n) }, [])
  const bind = useCallback((pairs: readonly { id: string; n: number }[]): void => {
    if (!pairs.length) return
    for (const p of pairs) held.current.delete(p.n)
    const next = { ...mapRef.current, ...Object.fromEntries(pairs.map((p) => [p.id, p.n])) }
    mapRef.current = next
    setMap(next)
  }, [setMap])
  return { map, refs, chips, onAdded, stripFrom, labelOf, restore, reserve, release, bind, nameOf: label }
}
