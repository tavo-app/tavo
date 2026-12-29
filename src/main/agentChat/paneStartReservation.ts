import { samePane, type PaneRef } from '../../shared/roomAgent.ts'
export interface PaneStartReservation<P> { readonly senderId: number; readonly pane: PaneRef; readonly paneEpoch: number; readonly generation: number; readonly params: P }
/** Independent of CLI/process leases. Only original main objects may claim a first start. */
export function createPaneStartReservations<P>() {
  let generation = 0
  const records = new Map<string, PaneStartReservation<P>>()
  const key = (wc: number, p: PaneRef) => `${wc}:${p.agentLeafId}`
  function invalidate(wc: number, pane: PaneRef): void { ++generation; records.delete(key(wc, pane)) }
  function current(r: PaneStartReservation<P>): boolean { return records.get(key(r.senderId, r.pane)) === r }
  return {
    prepare(senderId: number, pane: PaneRef, paneEpoch: number, params: P): PaneStartReservation<P> {
      const r = Object.freeze({ senderId, pane: Object.freeze({ ...pane }), paneEpoch, generation: ++generation, params: structuredClone(params) })
      records.set(key(senderId, pane), r); return r
    },
    get(wc: number, pane: PaneRef, epoch: number) { const r = records.get(key(wc, pane)); return r && r.paneEpoch === epoch && samePane(r.pane, pane) ? r : null },
    current, invalidate, manualStart: invalidate,
    claim(r: PaneStartReservation<P>): boolean { if (!current(r)) return false; invalidate(r.senderId, r.pane); return true },
    dropWindow(wc: number) { for (const r of records.values()) if (r.senderId === wc) invalidate(wc, r.pane) },
    dropAll() { ++generation; records.clear() }
  }
}
