// Two presentations, ONE plugin session. React never reparents the iframe tree.
// When canvas/split swaps placeholders, park the connected element before its old slot detaches.
import { useCallback, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
const liveBanks = new Map<string, DockPageBank>()
export const shelfHasPanel = (leaf: string, id: string) => !!liveBanks.get(leaf)?.target(id)
export class DockPageBank {
  constructor(private leaf: string) {}
  private pages = new Map<string, HTMLDivElement>()
  private listeners = new Set<() => void>()
  private park: HTMLDivElement | null = null
  subscribe = (f: () => void) => {
    this.listeners.add(f)
    return () => {
      this.listeners.delete(f)
    }
  }
  target = (key: string) => this.pages.get(key) ?? null
  private move(el: HTMLDivElement, to: HTMLElement) {
    if (el.parentElement === to) return
    const host = to as HTMLElement & { moveBefore?: (el: Node, anchor: Node | null) => void }
    if (el.isConnected && host.isConnected && host.moveBefore) host.moveBefore(el, null)
    else host.appendChild(el)
  }
  attach(key: string, el: HTMLElement) {
    liveBanks.set(this.leaf, this)
    const prev = this.pages.get(key)
    if (prev) {
      this.move(prev, el)
      return
    }
    const page = document.createElement('div')
    page.className = 'cs-retained-page'
    this.pages.set(key, page)
    this.move(page, el)
    for (const f of this.listeners) f()
  }
  detach(key: string, from: HTMLElement) {
    const page = this.pages.get(key)
    if (!page || page.parentElement !== from || !page.isConnected) return
    if (!this.park) {
      this.park = document.createElement('div')
      this.park.hidden = true
      this.park.inert = true
      document.body.appendChild(this.park)
    }
    this.move(page, this.park)
  }
  prune(keys: ReadonlySet<string>) {
    for (const [id, el] of this.pages)
      if (!keys.has(id)) {
        el.remove()
        this.pages.delete(id)
      }
  }
  dispose() {
    if (liveBanks.get(this.leaf) === this) liveBanks.delete(this.leaf)
    this.park?.remove()
    this.park = null
    this.pages.clear()
  }
}
export function DockPageSlot({ bank, id }: { bank: DockPageBank; id: string }): JSX.Element {
  const ref = useCallback(
    (() => {
      let last: HTMLElement | null = null
      return (el: HTMLDivElement | null) => {
        if (el) bank.attach(id, el)
        else if (last) bank.detach(id, last)
        last = el
      }
    })(),
    [bank, id]
  )
  return <div className="cs-page-slot" ref={ref} />
}
export function DockPageContent({
  bank,
  id,
  children
}: {
  bank: DockPageBank
  id: string
  children: ReactNode
}): JSX.Element | null {
  const target = useSyncExternalStore(bank.subscribe, () => bank.target(id))
  return target ? createPortal(<div className="cs-retained-page" data-pop="panel">{children}</div>, target) : null
}
