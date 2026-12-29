// 交回手机的那几句（returnedForPhone）的 id：跨进程不重复的发号器（P1b 尾巴 T1 复审 I1，2026-10-25）。
//
// 为什么不能用队列条目号：会话号是 `ac-${nextId++}`、队列条目号是 createUserQueue 的 serial，**每次启动都从 1 数**——
// 电脑一重启，同一对（会话号, 条目号）又会出现。手机只认 id：它还带着上个进程的确认 [3]，新进程里刚取消的那条 #3 还没放回就被这个过期的确认删了；
// 就算没有过期的确认，客户端「放回过的」里已经有 3，新的那句也会被当成重复跳过。
//
// 做法：进程起来那一刻的毫秒数 × RETURNED_IDS_PER_MS 起步，之后整个进程（所有会话共用）逐个 +1。
// · 两个进程的号不重叠，只要上一个进程发出的号少于「两次启动相隔的毫秒数 × RETURNED_IDS_PER_MS」——重启至少要几百毫秒，就是几十万条，远够；
//   真要撞上得同时满足三件事：新进程恰好在旧进程起来的那一毫秒附近起来（差不过旧进程发号数 / 1000 毫秒，时钟往回调也算在内）、
//   旧进程的过期确认活过了新进程的第一拍同步回包（网页和 iOS 都在那一拍就把它剪掉）、还是同一个会话号 ac-N——实际风险可以忽略；
// · 仍是正的安全整数（< 2^53，到 2255 年），JSON 原样往返，parseAckReturned 与网页 / iOS（64 位 Int）都认；
// · 不依赖随机数，测试里传 now 就能复现「重启」。
export const RETURNED_IDS_PER_MS = 1000

export function createReturnedIds(now: () => number = Date.now): () => number {
  const base = Math.floor(now()) * RETURNED_IDS_PER_MS
  let seq = 0
  return () => base + ++seq
}
