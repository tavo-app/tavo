import { create } from 'zustand'
import { useSubscription } from '../../ui/effects.ts'

export type TrayKind = 'available' | 'downloading' | 'ready' | 'failed'
export interface TrayNotice {
  id: string
  kind: TrayKind
  icon: JSX.Element
  title: string
  /** 标题下面那句：进度、从哪版到哪版 */
  note?: string
  /** 把卡请回来 */
  open: () => void
  /** 移走不再提；下载中的移不走（要先取消） */
  drop?: () => void
}

/** 固定顺序：用户自己点出来的在前，和三张卡谁让谁一致 */
const SOURCES = ['desktop', 'voice', 'cli'] as const
type Source = (typeof SOURCES)[number]
const NONE: TrayNotice[] = []
const useTray = create<Record<Source, TrayNotice[]>>(() => ({ desktop: NONE, voice: NONE, cli: NONE }))

export function useTrayNotices(): TrayNotice[] {
  const s = useTray()
  return SOURCES.flatMap((k) => s[k])
}

/** 一张卡登记它收着的那几条；传空数组 = 没收着 */
export function useTuckedNotices(source: Source, items: TrayNotice[]): void {
  useSubscription(items.length ? () => {
    useTray.setState({ [source]: items })
    return () => useTray.setState({ [source]: NONE })
  } : null, () => {}, JSON.stringify(items.map((i) => [i.id, i.kind, i.title, i.note])))
}

/** 胶囊上那颗铃铛的颜色：没成功的最要紧，其次是等你点的 */
export function trayTone(items: readonly Pick<TrayNotice, 'kind'>[]): TrayKind {
  for (const kind of ['failed', 'ready', 'available'] as const) if (items.some((i) => i.kind === kind)) return kind
  return 'downloading'
}
