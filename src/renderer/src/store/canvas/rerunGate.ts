// 「防重入 + 合并重跑」闸门（纯函数、零依赖，可被 node --test 直接加载）。
// 任务在跑时再来一次调用：不并发开第二份，而是记一笔「跑完再来一遍」；
// 一笔记账只换一次重跑（多次调用合并成一次），不会无限循环。

export function createRerunGate(): { run: (task: () => Promise<void>) => Promise<void> } {
  let running = false
  let pending = false
  return {
    async run(task) {
      if (running) {
        pending = true
        return
      }
      running = true
      try {
        do {
          pending = false
          await task()
        } while (pending)
      } finally {
        running = false
      }
    }
  }
}
