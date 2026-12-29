// 被上游拒绝的工具名，按 harness 版本落盘。
//
// 为什么要有这一步：上游删掉一个工具名之后，我们的 `--tools` 会让**每一次 `session/new`**
// 失败（`validateToolNames` 直接抛）。自愈的重试只解决当次会话；不记住的话每个新会话
// 都要再吃一次失败 —— 用户看到的是「打开对话先转十秒再报错」，每个会话一次。
//
// 三条纪律：
//  · **按版本键**：换了二进制，旧版本的拒绝集不该继续生效（新版本可能重新有了那个工具）。
//  · **merge 不覆盖**：同一版本可能先后因不同工具被拒。
//  · **写不进去就吞掉**：这只是优化，绝不能因为它让会话起不来。
//
// 零 electron import（`node --test` 裸跑）。

import fs from 'node:fs'
import path from 'node:path'

const FILE = 'tool-rejects.json'
/** 单版本上限。超过这个数字更可能是解析出了问题，不是上游真删了 40 个工具。 */
const CAP = 40
/** `--tools` 只收内建的 snake_case 名。别的形状一律丢掉，免得把报文里的杂质写进名单。 */
const TOOL_NAME = /^[a-z0-9_]+$/

function readAll(userData: string): Record<string, string[]> {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(userData, 'omp', FILE), 'utf8')) as unknown
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out: Record<string, string[]> = {}
    for (const [version, list] of Object.entries(raw as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue
      const names = list.filter((n): n is string => typeof n === 'string' && TOOL_NAME.test(n)).slice(0, CAP)
      if (names.length) out[version] = names
    }
    return out
  } catch {
    return {}
  }
}

/** 该版本的拒绝集；没有就 `[]`。坏文件当空，不抛。 */
export function readToolRejects(userData: string, version: string): string[] {
  return readAll(userData)[version] ?? []
}

/** 叠加写入（merge 去重、上限 40）。**任何失败都吞掉** —— 宁可下次会话再吃一次拒绝。 */
export function addToolRejects(userData: string, version: string, names: readonly string[]): void {
  const clean = names.filter((n): n is string => typeof n === 'string' && TOOL_NAME.test(n))
  if (!clean.length || !version) return
  const all = readAll(userData)
  const next = [...(all[version] ?? [])]
  for (const n of clean) if (!next.includes(n)) next.push(n)
  all[version] = next.slice(0, CAP)
  const file = path.join(userData, 'omp', FILE)
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(all, null, 2), { mode: 0o600 })
    fs.renameSync(`${file}.tmp`, file)
  } catch {
    /* 见文件头：优化失败不影响会话 */
  }
}
