// #root 的 inert 按持有者计数（首启 A 期 F6，2026-11-26）。
//
// 两种拦截层会把整个应用（#root）设成 inert：首启层（AgentOnboarding）与「版本作废」拦截层（RevokedGate）。
// 两者都 portal 到 body、不在 #root 里，所以 inert 只挡底下的应用。它们可能同时在（新装 + 启动发现作废），
// 各自 setAttribute / removeAttribute 的话，先关的那个会把另一个的挡一起摘掉——Tab 又能走进看不见的工作区。
// 所以按持有者计数：最后一个释放才摘；同一个释放函数调多次只算一次。

const holders = new WeakMap<object, number>()

/** 给 #root 挂 inert，返回释放函数；多方持有时最后一个释放才摘 */
export function holdRootInert(doc: Pick<Document, 'getElementById'> = document): () => void {
  holders.set(doc, (holders.get(doc) ?? 0) + 1)
  doc.getElementById('root')?.setAttribute('inert', '')
  let released = false
  return () => {
    if (released) return
    released = true
    const left = Math.max(0, (holders.get(doc) ?? 1) - 1)
    holders.set(doc, left)
    if (left === 0) doc.getElementById('root')?.removeAttribute('inert')
  }
}
