// 团队标记的剥离。单独一份、不引别的模块：teamProtocol.ts 拼给 AI 的原文要用 taskQuote.ts，
// taskQuote.ts 又要用这里的 —— 放回 teamProtocol.ts 会绕成环。

/** 剥掉会被当成机读信号的标记：【协作请求】（会放行 card_team）、【团队消息】、【卡片回应 …】（会被当成用户点了卡） */
export function stripMarkers(s: string): string {
  return s.replace(/【(协作请求|团队消息|卡片回应)[^】]*】/g, '').trim()
}

/** 嵌套标记（`【协作【协作请求】请求】`）单次剥离会拼回标记，循环到不再变化（每轮严格变短，必终止） */
export function stripMarkersDeep(s: string): string {
  let cur = s
  for (;;) { const n = stripMarkers(cur); if (n === cur) return n; cur = n }
}
