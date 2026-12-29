// 自建（authored）插件信任台账的主进程接线：密钥 / 台账放 userData，加载插件时盖章。
// 纯逻辑与测试在 pluginAuthoredLedger.ts / pluginStage.ts（零 electron）；这里只接 app.getPath('userData')。
//
// **密钥为什么是 0600 明文文件、不走 safeStorage**（2026-11-03 真机验收踩出来的）：
//   · safeStorage.isEncryptionAvailable() 本身就是一次**同步的钥匙串访问**，钥匙串锁着 / ACL 对不上时系统弹窗会把主线程整个卡住
//     （secrets.ts 的注释写得很清楚：启动路径绝不能调它）。而 authoredStatus 在 listPlugins 的热路径上——真机验收里它就是这样把安装工具卡死的。
//   · 密钥只用来挡「AI 在项目 / 插件目录里自己造一份有效的信任记录」（安全评审 S1）：密钥在 userData、不在项目也不在 ~/.eas，
//     AI 要伪造得专门跑去读应用数据目录里的密钥文件——这是明目张胆的越界，而不是顺手写一份收据。同一账户下什么都能读的恶意进程本来就挡不住。
//   · 没登记过自建插件的用户永远不会取密钥（hasAuthoredRecord 先看台账里有没有名字）。
import { app } from 'electron'
import path from 'node:path'
import { forgetAuthored, hasAuthoredRecord, loadOrCreateKey, recordAuthored, verifyAuthored, type LedgerIO } from './pluginAuthoredLedger.ts'
import { treeHashOf } from './pluginStage.ts'

const ledgerFile = (): string => path.join(app.getPath('userData'), 'plugin-authored.json')
let cachedKey: Buffer | undefined
function io(): LedgerIO {
  cachedKey ??= loadOrCreateKey(path.join(app.getPath('userData'), 'plugin-authored.key'))
  return { file: ledgerFile(), key: cachedKey }
}

// 插件列表会被频繁读取（每次都要重扫目录），整树哈希最多 4MB 但没必要每次算：同一目录 1 秒内复用上一次的判定。
// 窗口很短，且「改了文件」到「AI 看到降级」的延迟 ≤1 秒，可接受（安全评审 S2 要的是每次装载重算，不是每次读取）。
const memo = new Map<string, { at: number; state: 'none' | 'ok' | 'modified' }>()
const TTL_MS = 1000

/** 这个用户目录里的插件是不是「自建且没被改过」。none = 台账里没有（普通本地插件）。 */
export function authoredStatus(name: string, dir: string, now: number = Date.now()): 'none' | 'ok' | 'modified' {
  const hit = memo.get(dir)
  if (hit && now - hit.at < TTL_MS) return hit.state
  let state: 'none' | 'ok' | 'modified'
  try {
    if (!hasAuthoredRecord(ledgerFile(), name)) state = 'none' // 没登记：不取密钥、不算哈希
    else { const h = treeHashOf(dir); state = h ? verifyAuthored(io(), name, h) : 'modified' } // 算不出哈希（出现符号链接等）= 被动过
  } catch { state = 'none' }
  memo.set(dir, { at: now, state })
  return state
}

export function recordInstalledAuthored(name: string, treeHash: string): void { recordAuthored(io(), name, treeHash); memo.clear() }
export function forgetInstalledAuthored(name: string): void { forgetAuthored({ file: ledgerFile(), key: Buffer.alloc(32) }, name); memo.clear() } // 摘记录不需要真密钥
