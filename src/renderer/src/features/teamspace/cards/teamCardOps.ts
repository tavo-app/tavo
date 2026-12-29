// 团队卡片的写操作（渲染层）：发布 / 改字 / 撤回（延迟提交 + 撤销提示条）/ 错误码翻文案。
// 副作用（提示条）走 deps，node --test 里换成假的；默认实现按需动态 import store，免得纯逻辑测试把整个 store 拖进来。
import type { Card, CardInput, CardIpcResult, CardPatch } from '../../../../../shared/roomCards.ts'
import { t } from '../../../i18n.ts'
import { hideCard, unhideCard } from './cardsStore.ts'
import { commitPos } from './cardPositions.ts'

export interface ToastOpts { text: string; actions: Array<{ label: string; run: () => void }> }
export const deps: { toast: (o: ToastOpts) => void } = {
  toast: (o) => { void import('../../../store').then((m) => m.useStore.getState().showSpaceToast(o)) }
}

/** 撤回提示条（SpaceToast 6 秒自动消失）之外多留 0.5 秒：提示条没了才真删；真删的定时器与提示条生命周期无关 */
export const WITHDRAW_COMMIT_MS = 6500

type RoomApi = {
  cardPublish: (s: string, i: CardInput) => Promise<CardIpcResult>
  cardUpdate: (s: string, id: string, p: CardPatch) => Promise<CardIpcResult>
  cardRemove: (s: string, id: string) => Promise<CardIpcResult>
}
const api = (): RoomApi => (globalThis as unknown as { window: { api: { room: RoomApi } } }).window.api.room

/** 错误码 → 词典键（纯函数，单测逐个覆盖） */
export function errorKey(code: string | undefined): string {
  switch (code) {
    case 'limit': return 'teamCards.err.limit'
    case 'too-long': return 'teamCards.err.tooLong'
    case 'forbidden': return 'teamCards.err.forbidden'
    case 'closed': return 'teamCards.err.closed'
    case 'offline': return 'teamCards.err.offline'
    case 'not-found': return 'teamCards.err.notFound'
    case 'rate-limited': return 'teamCards.err.rateLimited'
    case 'store-error': return 'teamCards.err.storeError'
    default: return 'teamCards.err.badInput' // bad-input / bad-args / no-room / 未知
  }
}
export const errorText = (code: string | undefined): string => t(errorKey(code) as 'teamCards.err.limit')

/** 发布一张卡；给了 pos 且成功 → 把位置记下来（本机，落点就是用户点的地方） */
export async function publishCard(spaceId: string, input: CardInput, pos?: { x: number; y: number }): Promise<CardIpcResult> {
  let r: CardIpcResult
  try { r = await api().cardPublish(spaceId, input) } catch { return { ok: false, error: 'offline' } }
  if (r.ok && pos && r.card) commitPos(spaceId, r.card.id, pos.x, pos.y)
  return r
}

export async function updateCardText(spaceId: string, id: string, patch: CardPatch): Promise<CardIpcResult> {
  try { return await api().cardUpdate(spaceId, id, patch) } catch { return { ok: false, error: 'offline' } }
}

/** 撤回：先在本机藏起来并出提示条；撤销就还原；提示条期满后才真调 cardRemove，失败则还原并提示 */
export async function withdrawCard(spaceId: string, card: Card): Promise<void> {
  hideCard(card.id)
  let undone = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const title = card.title || card.text.split('\n')[0] || ''
  const done = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      timer = null
      if (undone) { resolve(); return }
      void (async () => {
        let r: CardIpcResult
        try { r = await api().cardRemove(spaceId, card.id) } catch { r = { ok: false, error: 'offline' } }
        if (!r.ok && r.error !== 'not-found') { unhideCard(card.id); deps.toast({ text: errorText(r.error), actions: [] }) }
        resolve()
      })()
    }, WITHDRAW_COMMIT_MS)
    deps.toast({
      text: t('teamCards.withdrawn', { title }),
      actions: [{ label: t('teamCards.undo'), run: () => { undone = true; if (timer) { clearTimeout(timer); timer = null } unhideCard(card.id); resolve() } }]
    })
  })
  return done
}
