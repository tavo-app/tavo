// 渲染层的账号登记表（多账号，2026-11-02）：模块级单例 + useSyncExternalStore，全窗口只订阅一次主进程的 accounts:changed。
import { useSyncExternalStore } from 'react'
import { emptyAccountsState, type AccountsState } from '../../../../shared/accounts.ts'

let state: AccountsState = emptyAccountsState()
const subs = new Set<() => void>()
let started = false

function set(next: AccountsState): void {
  state = next
  subs.forEach((f) => f())
}

function start(): void {
  if (started) return
  started = true
  const api = (window as unknown as { api?: Window['api'] }).api
  if (!api?.accounts) return
  api.accounts.onChanged(set)
  void api.accounts.get().then(set).catch(() => undefined)
}

export function useAccounts(): AccountsState {
  start()
  return useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => state
  )
}
