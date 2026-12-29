// 执行清单「按对话归属」的两处用户消息汇合点逻辑（session.ts deliverMessage 调用）：
// ① 补发 plan.progress 只取本对话（ownerKey）的清单；② 每个 live 会话只一次的「续接提示」。
// 抽成纯函数 + 注入依赖，便于不起整个 session 沙箱就钉住行为。
export interface PlanResumeLive { rec: { owner?: string; cwd: string }; planResumeHinted?: boolean }
export interface PlanResumeDeps<S> {
  enabled: () => boolean
  ownerKey: (live: PlanResumeLive) => string | null
  progress: (cwd: string, ownerKey: string) => S | null
  resume: (cwd: string, ownerKey: string) => string | null
}

/**
 * 返回要补发的进度摘要，以及要追加到「发给 CLI 的那一份原文」末尾的提示。
 * **这里不消耗 `planResumeHinted`**：只有消息真的写进 CLI 之后，由调用方（session.ts 各投递点）置位；
 * 被拒收 / 取消 / 启动失败（message.unsent）的消息 AI 没收到，下一条还要再提示。
 * 斜杠命令 / skill（以 `/` 开头）不加提示，也不消耗机会。
 */
export function planOnUserMessage<S>(live: PlanResumeLive, message: string, deps: PlanResumeDeps<S>): { progress: S | null; hint: string | null } {
  if (live.rec.owner === 'assistant' || !deps.enabled()) return { progress: null, hint: null }
  const key = deps.ownerKey(live)
  if (!key) return { progress: null, hint: null } // 归属解析失败：宁缺勿错
  const progress = deps.progress(live.rec.cwd, key)
  let hint: string | null = null
  if (!live.planResumeHinted && !message.trimStart().startsWith('/')) hint = deps.resume(live.rec.cwd, key)
  return { progress, hint }
}

/** 发给 CLI 的最终文本：用户原文 + 提示。pending / unsent / 队列里一律保留原文，只在写出的那一刻拼。 */
export function withPlanHint(message: string, hint: string | null): string {
  return hint ? message + '\n\n' + hint : message
}
