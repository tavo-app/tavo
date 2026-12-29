// 总纲领给别家 agent 看的那一份（TAVO harness、OpenCode、goose、Kimi……）：它们不读 Claude / Codex 配置目录里的总纲领，由 TAVO 起对话时带上。
// 取 Claude 那份，没有才取 Codex 那份（两份同级互通，不并着给，免得同一条说两遍、说得不一样）；去掉点名 Claude / Codex 的条目与自动写的段落。
// 和项目规范分开给、不混写。跟着设置里「总纲领互通」走，关了就不带。
import fs from 'node:fs'
import path from 'node:path'

import { writeFileAtomic } from '../atomicFile.ts'
import { sharedText } from './entries.ts'
import { readSide } from './engine.ts'

export const GLOBAL_RULES_MAX_BYTES = 32 * 1024
const HEAD = '下面是用户对所有项目都生效的总规范，照它办；和项目自己的规矩冲突时以项目的为准：' // i18n-allow: 发给 AI 的规范说明
const CUT = '\n\n（总规范太长，后面截掉了）' // i18n-allow: 发给 AI 的规范说明

export interface GlobalRulesSource { enabled: boolean; claude: string; agents: string }

/** 开关与位置由 runtime.ts 启动时登记：起 ACP 进程那一圈文件不许引 electron（`acp/electronFree.test.ts`）。没登记 = 不带 */
let source: (() => GlobalRulesSource) | null = null
export function setGlobalRulesSource(fn: (() => GlobalRulesSource) | null): void { source = fn }
export function currentGlobalRules(): string | undefined {
  try { return source ? globalRulesText(source()) : undefined } catch { return undefined }
}

export function globalRulesText(src: GlobalRulesSource, max = GLOBAL_RULES_MAX_BYTES): string | undefined {
  if (!src.enabled) return undefined
  for (const file of [src.claude, src.agents]) {
    const f = readSide(file, 'global')
    const body = f.state === 'ok' ? sharedText(f.text) : ''
    if (!body) continue
    const full = `${HEAD}\n\n${body}`
    if (Buffer.byteLength(full, 'utf8') <= max) return full
    // 按行截：不切开一个字，也不留半条
    let out = '', used = Buffer.byteLength(CUT, 'utf8')
    for (const line of full.split('\n')) { used += Buffer.byteLength(line, 'utf8') + 1; if (used > max) break; out += line + '\n' }
    return out.trimEnd() + CUT
  }
  return undefined
}

/** 落成一个文件给只收文件路径的那几家（OpenCode 的 instructions、TAVO harness 受管目录的 AGENTS.md）；没有内容就删掉旧的、回 undefined。写不了只是少带一份，不拦起对话 */
export function writeGlobalRules(file: string, text: string | undefined): string | undefined {
  try {
    if (!text) { fs.rmSync(file, { force: true }); return undefined }
    let old: string | null = null
    try { old = fs.readFileSync(file, 'utf8') } catch { /* 还没有 */ }
    if (old !== text + '\n') { fs.mkdirSync(path.dirname(file), { recursive: true }); writeFileAtomic(file, text + '\n') }
    return file
  } catch (e) {
    console.error('[rulesSync] 总规范没带上', (e as Error).message)
    return undefined
  }
}
