// ET 额度的显示焦点与本机固定偏好；不保存第二份模型配置。
export interface OmpQuotaFocus { leafId: string; cli: string; provider?: string }
import type { OmpQuotaSelection } from '../../../../shared/quotaSegments.ts'
export type { OmpQuotaSelection } from '../../../../shared/quotaSegments.ts'

export function selectOmpQuotaView(focus: OmpQuotaFocus | null, pinned: string | null): OmpQuotaSelection {
  if (pinned) return { all: false, provider: pinned }
  if (focus?.cli === 'omp') return { all: false, provider: focus.provider }
  return { all: true }
}

const PIN_KEY = 'eas.quotaProvider.pinned'
const EVENT = 'eas:ompQuotaView'
let focus: OmpQuotaFocus | null = null

function broadcast(): void {
  window.dispatchEvent(new CustomEvent(EVENT))
}

export function readPinnedOmpProvider(): string | null {
  try {
    return localStorage.getItem(PIN_KEY)
  } catch {
    return null
  }
}

export function setPinnedOmpProvider(provider: string | null): void {
  if (readPinnedOmpProvider() === provider) return
  try {
    if (provider) localStorage.setItem(PIN_KEY, provider)
    else localStorage.removeItem(PIN_KEY)
  } catch {
    /* 隐私模式写不了时，本次会话内仍通过事件更新。 */
  }
  broadcast()
}

export function readOmpQuotaFocus(): OmpQuotaFocus | null {
  return focus
}

export function setOmpQuotaFocus(next: OmpQuotaFocus): void {
  if (focus?.leafId === next.leafId && focus.cli === next.cli && focus.provider === next.provider) return
  focus = next
  broadcast()
}

export function clearOmpQuotaFocus(leafId: string): void {
  if (focus?.leafId !== leafId) return
  focus = null
  broadcast()
}

export function subscribeOmpQuotaView(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange)
  return () => window.removeEventListener(EVENT, onChange)
}
