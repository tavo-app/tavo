// 「最近几次是谁用的」的 electron 一侧（2026-12-21）：索引文件 IO、扫描线程准入、记录目录在哪。
// 只在用户点「一键统计」时扫；打开用量页只读索引 + 现查对话标题。清空统计时索引一起删（usageRuntime 调 clearWho）。
import { app } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { accountsStore } from '../accounts/service'
import { applicationHome } from '../appHome.ts'
import { loadProjects } from '../projects/projects'
import { runOneShotWorker } from '../runtime/oneShotWorker.ts'
import { projectAttribution } from '../runtime/projectAttribution.ts'
import type { SkillWhoChats, SkillWhoData } from '../../shared/skillUsage.ts'
import { skillRootsForUsage } from './index'
import { emptyWho, mergeWho, sanitizeWho, type WhoIndex } from './whoIndex.ts'
import type { WhoScanInput, WhoScanResult, WhoSource } from './whoScan.ts'

const file = (): string => path.join(app.getPath('userData'), 'skill-usage-who.json')

function readIndex(): WhoIndex {
  try { return sanitizeWho(JSON.parse(fs.readFileSync(file(), 'utf8'))) } catch { return emptyWho() }
}
function writeIndex(idx: WhoIndex): void {
  const tmp = file() + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(idx), { mode: 0o600 })
  fs.renameSync(tmp, file())
}

/** 三家的记录目录（含后加账号自己的配置目录）。只给路径，不读凭据 */
function sources(): WhoSource[] {
  const home = applicationHome()
  const claude = [path.join(home, '.claude')], codex = [path.join(home, '.codex')]
  try {
    const dirs = accountsStore().configDirs()
    claude.push(dirs.default.claude); codex.push(dirs.default.codex)
    for (const d of Object.values(dirs.accounts)) { claude.push(d); codex.push(d) }
  } catch { /* 登记表读不到就只看默认目录 */ }
  const uniq = (dirs: string[], sub: string): string[] => [...new Set(dirs.filter(Boolean).map((d) => path.resolve(d, sub)))]
  return [
    ...uniq(claude, 'projects').map((dir) => ({ cli: 'claude', dir })),
    ...uniq(codex, 'sessions').map((dir) => ({ cli: 'codex', dir })),
    { cli: 'omp', dir: path.join(app.getPath('userData'), 'omp', 'agent', 'sessions') }
  ]
}

const sidsOf = (idx: WhoIndex): string[] => [...new Set(Object.values(idx.skills).flatMap((r) => Object.values(r).flatMap((b) => b.recent.map((u) => u.sid))))]

async function runWorker(windowId: number, idx: WhoIndex, scan: WhoScanInput | null): Promise<{ scan: WhoScanResult | null; chats: SkillWhoChats }> {
  const { createWhoScanWorker } = await import('./whoScanHost.ts')
  return runOneShotWorker<{ scan: WhoScanResult | null; chats: SkillWhoChats }>({
    idPrefix: 'skill-who', label: 'skill 使用记录统计', windowId, projectId: null,
    cost: { cpu: Math.max(7, 100 / Math.max(1, os.availableParallelism())), memoryBytes: 256 * 1024 ** 2 },
    createWorker: () => createWhoScanWorker({ workerData: { scan, historyDir: path.join(app.getPath('userData'), 'agent-history'), sids: sidsOf(idx) }, resourceLimits: { maxOldGenerationSizeMb: 1024 } }),
    pick: (m) => m.out as { scan: WhoScanResult | null; chats: SkillWhoChats } | undefined
  })
}

/** 打开用量页时读：索引 + 对话标题。标题查不到不影响显示 */
export async function getWho(windowId: number): Promise<SkillWhoData> {
  const idx = readIndex()
  let chats: SkillWhoChats = {}
  if (Object.keys(idx.skills).length) try { chats = (await runWorker(windowId, idx, null)).chats } catch { /* 没标题就只显示时间、项目、AI */ }
  return { scannedAt: idx.scannedAt, skills: idx.skills, chats, failed: 0 }
}

let running: Promise<SkillWhoData> | null = null
let generation = 0
/** 一键统计。同时点几次（几个窗口）只扫一遍 */
export function scanWhoNow(windowId: number): Promise<SkillWhoData> {
  running ??= (async () => {
    const gen = generation
    const prev = readIndex()
    const { scan, chats } = await runWorker(windowId, prev, { sources: sources(), since: prev.scannedAt, files: prev.files, skillRoots: skillRootsForUsage(), home: os.homedir() })
    if (!scan) throw Error('no scan result')
    const projects = loadProjects()
    const next = mergeWho(prev, scan, (cwd) => projectAttribution(cwd, projects))
    if (gen === generation) writeIndex(next) // 扫描途中点了清空：结果照样给他看，但不再写回盘上
    return { scannedAt: next.scannedAt, skills: next.skills, chats, failed: scan.failed }
  })().finally(() => { running = null })
  return running
}

export function clearWho(): void {
  generation++
  fs.rmSync(file(), { force: true })
}
