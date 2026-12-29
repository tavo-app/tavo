// 不报价的 CLI（目前是 Codex）按单价估一个花费，给协作看板与「协作」页一个量级感。
//
// **这是估算，不是账单**：界面一律显示「≈$ · 估算」；用 ChatGPT 账号跑 Codex 时实际不按 token 计费，
// 这个数是「按 API 价折算大概值多少」。CLI 自己报了价（Claude / omp 付费模型）就用它报的，不估。
//
// 单价表的规矩：
//   · 只收各来源一致的型号；说法冲突的（如 gpt-5.6-sol）不收 —— 模型不在表里就不出数字，不猜
//   · 写明生效日期与来源；超过 90 天界面提示「单价可能过期」
//   · 来源（2026-10-20 查）：第三方汇总页（morphllm / cloudzero / aipricing.guru / metacto），
//     **未经 OpenAI 官方价目页核对**；更新时以官方页为准、改日期
//
// 纯函数、不引 electron，node --test 直接跑。

export interface ModelPrice {
  /** 美元 / 每百万 token */
  inPerM: number
  cachedInPerM: number
  outPerM: number
}

export const PRICE_TABLE_DATE = '2026-10-20'
export const PRICE_STALE_DAYS = 90

const PRICES: Record<string, ModelPrice> = {
  'gpt-6-astra': { inPerM: 10, cachedInPerM: 1, outPerM: 50 },
  'gpt-5.5': { inPerM: 5, cachedInPerM: 0.5, outPerM: 30 },
  'gpt-5': { inPerM: 1.25, cachedInPerM: 0.125, outPerM: 10 },
  'gpt-5-codex': { inPerM: 1.25, cachedInPerM: 0.125, outPerM: 10 }
}

/** 模型名 → 单价。认 `openai/gpt-5.5` 这种带前缀的写法；不在表里返回 undefined */
export function priceOf(model?: string): ModelPrice | undefined {
  if (!model) return undefined
  const id = model.trim().toLowerCase().replace(/^openai\//, '')
  return Object.prototype.hasOwnProperty.call(PRICES, id) ? PRICES[id] : undefined
}

/** 一轮的估算花费。inputIncludesCached（Codex）时 inputTokens 已含缓存部分，要拆开按两档价算 */
export function estimateUsd(
  price: ModelPrice,
  usage: { inputTokens?: number; outputTokens?: number; cachedInputTokens?: number; inputIncludesCached?: boolean }
): number {
  const cached = usage.cachedInputTokens ?? 0
  const fresh = Math.max(0, (usage.inputTokens ?? 0) - (usage.inputIncludesCached ? cached : 0))
  return (fresh * price.inPerM + cached * price.cachedInPerM + (usage.outputTokens ?? 0) * price.outPerM) / 1_000_000
}

/** 单价表是不是太旧了（界面提示「单价可能过期」） */
export function priceTableStale(now: number, tableDate = PRICE_TABLE_DATE): boolean {
  const t = Date.parse(`${tableDate}T00:00:00Z`)
  return Number.isFinite(t) && now - t > PRICE_STALE_DAYS * 86_400_000
}
