// 首启落地登记的「第一句」（首启 v2 任务 6；护栏 03b「首启落地」第 ⑥b 步）。
// landStarter 建好起步对话后在这里登记（按 leafId），AgentChatView 在这个对话就绪、还没有任何轮次时取一次 ——
// 用 claimFirstSend 取：取走期间别处取不到、发出去那一拍才算用掉，所以只会发一次（重挂载、换视图都不会再发）；
// 取到还没发就被卸载（画布视口裁剪会卸挂载）→ 放回，重挂载照样发（任务 8）。只在内存里：退出重开不补发（那时落地已经写了 done）。
// 取到之后放进输入框、按回车那一个 handleSend 发出去，不另拼消息。
// 放在 store/ 而不是 features/agentChat/：store 不许引 features（importBoundaries，纯类型也算），这里由 store 登记、功能来取。
// 模型选择的形状与 features/agentChat/startupParams.ts 的 StartupChoice 一致（结构类型，那边直接能传进 setPageChoice）。
export type FirstSendChoice = { model: string; effort: string }

const pending = new Map<string, { text: string; choice?: FirstSendChoice }>()

export function queueFirstSend(leafId: string, text: string, choice?: FirstSendChoice): void {
  if (!text.trim()) return
  pending.set(leafId, choice ? { text, choice } : { text })
}

/** 只看、不取：这个对话还有没有登记着、没发出去的第一句。「上手」清单第一次点开时据此判「派没派任务」（2026-12-18），不新存状态 */
export function hasFirstSend(leafId: string): boolean {
  return pending.has(leafId)
}

export function takeFirstSend(leafId: string): { text: string; choice?: FirstSendChoice } | undefined {
  const p = pending.get(leafId)
  pending.delete(leafId)
  return p
}

/** 取走、但还没发出去的一份（任务 8，Ruling 11 Minor 1）。取与发是两拍（先放进输入框、下一拍再按回车那一个发送函数），
 *  中间组件被卸载（画布视口裁剪会卸挂载）时 release() 放回，下次挂载照样取到；真发出去那一拍先 sent()，之后 release 不再放回。 */
export type FirstSendClaim = { text: string; choice?: FirstSendChoice; sent(): void; release(): void }

export function claimFirstSend(leafId: string): FirstSendClaim | undefined {
  const p = takeFirstSend(leafId)
  if (!p) return undefined
  let done = false
  return {
    ...p,
    sent: () => { done = true },
    release: () => {
      if (done) return
      done = true
      // 取走之后又登记了新的一句：以新的为准，不拿旧的盖掉
      if (!pending.has(leafId)) pending.set(leafId, p)
    }
  }
}
