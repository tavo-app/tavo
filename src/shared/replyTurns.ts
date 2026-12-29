// 「这一轮是不是普通的助手回答」只在这里判（2026-11-26）。
//
// 压缩线（compact）、团队消息卡（team）、失败卡（failure）在数据里的 role 也是 'assistant'、text 为空
// （为什么不另开一种 role，见 chatReduce.ts 里 Turn.compact 的说明），但界面走各自的组件
// （CompactDivider / TeamMessageCard / FailureCard），**它们不画工具摘要、不画图片卡、不画文件链接**。
//
// 所以凡是「按一次回答 / 一段归拢，再挂到其中某一轮上去画」的东西，只按 role 认人就会出事：
// 归拢的终点落到这三种轮次身上，东西就整行画不出来。2026-11-26 实测，一段回答后面紧跟失败卡或团队消息卡时，
// 那一段的工具摘要和「本次产出」文件链接一起消失（当时各处都是 `role === 'assistant'`）。
// 它们也不是这段回答的一部分 —— 团队消息只在上一轮结束后才投进来，失败卡是一轮的收尾，压缩线是时间轴上的一道线：
// 都是**边界**，前后算两段。
//
// 纯函数、不引任何东西：主进程（手机视图）和渲染层都能用。

/** 普通的助手回答：由 MessageTurn 画的那种。压缩线 / 团队消息卡 / 失败卡不算。 */
export function isReplyTurn(turn: { role: string; compact?: unknown; team?: unknown; failure?: unknown }): boolean {
  return turn.role === 'assistant' && !turn.compact && !turn.team && !turn.failure
}
