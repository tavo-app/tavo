// Bot transcripts already carry CLI accounting. Keep raw independent counters here: the global
// chat Meter totals cached input and requires BOTH input and output, so cannot represent partial
// receipts or preserve the meaning of inputTokens in old Bot archives. Never estimate from text.
import type { BotConversationUsage } from '../../shared/botConversation.ts'

const counts = ['inputTokens','cacheReadTokens','cacheWriteTokens','outputTokens','retryEvents'] as const
const keys = [...counts, 'costUsd','requestedModel','effectiveModels']
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const isCost = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
const plain = (v:unknown):v is Record<string,unknown> => !!v && typeof v==='object' &&
  !Array.isArray(v) && [null,Object.prototype].includes(Object.getPrototypeOf(v))
export const modelId = (v:unknown):v is string => typeof v==='string' && v.length<=160 &&
  /^[a-zA-Z0-9][a-zA-Z0-9._:+[\]-]*(?:\/[a-zA-Z0-9][a-zA-Z0-9._:+[\]-]*){0,2}$/.test(v)
const modelsOk = (v:unknown):v is string[] => Array.isArray(v) && v.length>0 && v.length<=8 &&
  v.every(modelId) && new Set(v).size===v.length

/** Extract an allowlist from an engine result; invalid optional fields do not discard sound ones. */
export function measuredUsage(v:unknown, cost?:unknown):BotConversationUsage|undefined {
  const src = plain(v) ? v : {}
  const dst:BotConversationUsage = {}
  for(const field of counts) if(isCount(src[field])) dst[field]=src[field]
  if(isCost(src.costUsd)) dst.costUsd=src.costUsd
  else if(isCost(cost)) dst.costUsd=cost
  if(modelId(src.requestedModel)) dst.requestedModel=src.requestedModel
  if(modelsOk(src.effectiveModels)) dst.effectiveModels=[...src.effectiveModels].sort()
  return Object.keys(dst).length ? dst : undefined
}
export function validStoredUsage(v:unknown):boolean {
  return v===undefined || (plain(v) && Object.keys(v).length>0 &&
    Object.keys(v).every(k=>keys.includes(k) && v[k]!==undefined) &&
    counts.every(k=>v[k]===undefined || isCount(v[k])) &&
    (v.costUsd===undefined || isCost(v.costUsd)) && (v.requestedModel===undefined || modelId(v.requestedModel)) &&
    (v.effectiveModels===undefined || modelsOk(v.effectiveModels)))
}
export function sameUsage(a?:BotConversationUsage,b?:BotConversationUsage):boolean {
  return counts.every(key=>a?.[key]===b?.[key]) && a?.costUsd===b?.costUsd &&
    a?.requestedModel===b?.requestedModel && JSON.stringify(a?.effectiveModels)===JSON.stringify(b?.effectiveModels)
}

/** On a USD budget stop, Claude's result.usage omits the response that crossed the threshold.
 * modelUsage includes it. Take one source only; an absent field in any model makes that total
 * unknown. The result USD field is still the CLI's estimate, not a charge or a spending grant. */
function budgetStopCounts(raw:unknown, observed:string[]):Partial<BotConversationUsage> {
  if(!plain(raw))return {}
  const ids=Object.keys(raw)
  if(!modelsOk(ids)||!observed.every(id=>ids.includes(id)))return {}
  const modelRows=ids.map(id=>raw[id])
  if(!modelRows.every(plain))return {}
  const total=(field:string)=>{
    let sum=0
    for(const row of modelRows){
      const n=row[field]
      if(!isCount(n)||!Number.isSafeInteger(sum+n))return undefined
      sum+=n
    }
    return sum
  }
  return {inputTokens:total('inputTokens'),cacheReadTokens:total('cacheReadInputTokens'),
    cacheWriteTokens:total('cacheCreationInputTokens'),outputTokens:total('outputTokens')}
}

/** Single, non-resumed, tool-free coordinator process. Never add message deltas or cost to
 * the result's totals; a failure may have credible usage without a successful delivery. */
export function claudeReceipt(result:unknown, observedModels:string[], retryEvents:number) {
  const r=plain(result) && result.type==='result' && typeof result.is_error==='boolean' ? result : {}
  const usage=plain(r.usage) ? r.usage : {}
  const models=plain(r.modelUsage) ? Object.keys(r.modelUsage) : []
  const tokens=r.subtype==='error_max_budget_usd' ? budgetStopCounts(r.modelUsage,observedModels) : {
    inputTokens:usage.input_tokens, cacheReadTokens:usage.cache_read_input_tokens,
    cacheWriteTokens:usage.cache_creation_input_tokens, outputTokens:usage.output_tokens }
  return measuredUsage({ ...tokens,
    costUsd:r.total_cost_usd, effectiveModels:models.length ? models : observedModels,
    retryEvents:retryEvents || undefined })
}

/** Native (stream-json) Claude Bot session, one per CLI process: the same receipt as the one-shot
 * path, built from raw lines. Models and retry notices count since the previous result. The result's
 * USD field is cumulative for the process (same rule as usage/core.ts UsageBook): a turn's cost is the
 * delta to the previous result of this process; the first result has no baseline and reports none. */
export function createNativeClaudeReceipts() {
  let models=new Set<string>(), retries=0, previous:number|undefined
  /** null: not a result line. undefined: a result that reported nothing usable. */
  return function push(line:string):BotConversationUsage|undefined|null {
    let v:unknown
    try { v=JSON.parse(line) } catch { return null }
    if(!plain(v))return null
    const m=plain(v.message)?v.message:undefined
    if(v.type==='assistant' && m?.role==='assistant' && modelId(m.model) && models.size<9) models.add(m.model)
    if(v.type==='system' && v.subtype==='api_retry') retries++
    if(v.type!=='result')return null
    let cost:number|undefined
    if(isCost(v.total_cost_usd)) { if(previous!==undefined && v.total_cost_usd>=previous) cost=v.total_cost_usd-previous; previous=v.total_cost_usd }
    else previous=undefined // a gap must not charge its cumulative cost to the next measured turn
    const usage=claudeReceipt({...v,total_cost_usd:cost},[...models],retries)
    models=new Set(); retries=0
    return usage
  }
}

/** One Bot request that spanned several native turns (a workbench card pauses it). Totals are
 * known only when every turn reported that field; an unfinished turn is `undefined`. */
export function combinedUsage(parts:(BotConversationUsage|undefined)[]):BotConversationUsage|undefined {
  if(parts.length<2)return parts[0]
  const out:Record<string,unknown>={}
  for(const field of [...counts.filter(f=>f!=='retryEvents'),'costUsd'] as const)
    if(parts.every(p=>p?.[field]!==undefined)) out[field]=parts.reduce((sum,p)=>sum+(p![field] as number),0)
  const retries=parts.reduce((sum,p)=>sum+(p?.retryEvents??0),0)
  if(retries) out.retryEvents=retries
  const models=[...new Set(parts.flatMap(p=>p?.effectiveModels??[]))]
  if(models.length) out.effectiveModels=models
  return measuredUsage(out)
}
