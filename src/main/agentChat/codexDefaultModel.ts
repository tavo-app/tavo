// Codex 没指定模型时实际用的是哪个：读 config.toml **顶层**的 `model = "…"`。
//
// 为什么要它：Codex 的 session.ready 不报模型名（codexEvents.ts 里是空串），
// 用户又常常不在 Eas-Term 里指定模型 —— 不知道模型就没法按单价估花费（teamCost 的 estCostUsd）。
// 只解析顶层那一行，`[profiles.x]` 之类小节里的 model 不算（那是别的配置组的）。
// 只读、按 mtime 缓存；读不到 / 没写就是 undefined —— 估算那侧会显示「—」，不猜。

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** 纯函数：从 config.toml 原文里取顶层 model。node --test 直接跑 */
export function topLevelModel(toml: string): string | undefined {
  for (const raw of toml.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith('[')) return undefined // 进了第一个小节，顶层结束
    const m = /^model\s*=\s*"([^"\n]{1,120})"\s*(#.*)?$/.exec(line)
    if (m) return m[1].trim() || undefined
  }
  return undefined
}

const cache = new Map<string, { mtimeMs: number; model: string | undefined }>()

export function codexDefaultModel(codexHome?: string): string | undefined {
  const file = path.join(codexHome || path.join(os.homedir(), '.codex'), 'config.toml')
  try {
    const st = fs.statSync(file)
    const hit = cache.get(file)
    if (hit && hit.mtimeMs === st.mtimeMs) return hit.model
    const model = topLevelModel(fs.readFileSync(file, 'utf8'))
    cache.set(file, { mtimeMs: st.mtimeMs, model })
    return model
  } catch {
    return undefined
  }
}
