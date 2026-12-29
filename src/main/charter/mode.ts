// charterMode：legacy（默认，完全不动）/ shadow（只在本机写对账日志）/ on（保留值，本期不替换投递）。
// 存在 userData 下独立的 charter-mode.json，**不放进 capability-preferences.json**：
// 那份文件读取时要求三个布尔键齐全，bundle.json 还用 exactKeys 校验，往里塞新键会让校验失败、三个模块被整体关掉。
// 缺失、损坏、未知值一律当 legacy —— 默认状态下这套东西不存在。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CharterMode } from '../../shared/charter/types.ts'

export const MODE_FILE = 'charter-mode.json'

export function readCharterMode(userData: string): CharterMode {
  try {
    const v: unknown = JSON.parse(readFileSync(join(userData, MODE_FILE), 'utf8'))
    const m = v && typeof v === 'object' ? (v as { schemaVersion?: unknown; mode?: unknown }) : {}
    if (m.schemaVersion === 1 && (m.mode === 'shadow' || m.mode === 'on' || m.mode === 'legacy')) return m.mode
  } catch { /* 没有或损坏：当 legacy */ }
  return 'legacy'
}

/** 本期还没有「替换投递」这一步：on 先按 shadow 处理（只对账，不改任何 CLI 收到的文字）。 */
export function effectiveMode(mode: CharterMode): 'legacy' | 'shadow' {
  return mode === 'legacy' ? 'legacy' : 'shadow'
}
