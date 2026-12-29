// 模型清单的落盘读写（userData/model-catalog.json）：读、探测成功后写、删账号后清理。
// 2026-12-14 从 session.ts 原样搬出（降熵 C1），函数体一字未改；取值规则仍在 modelCatalog.ts（纯函数）。
// 这里依赖 electron 的 app.getPath，所以不并进 modelCatalog.ts。不引 session.ts（反向引用会成环）。
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { parseCatalog, staleCatalogKeys, type CatalogFile } from './modelCatalog.ts'
import { resetCodexModelsCache } from './codexModels.ts'

/** 模型清单落盘的位置。**不是硬编码的清单**，是这台机器上真实探测成功过的那份。 */
function catalogPath(): string {
  return path.join(app.getPath('userData'), 'model-catalog.json')
}

export function readCatalog(): CatalogFile {
  try {
    return parseCatalog(JSON.parse(fs.readFileSync(catalogPath(), 'utf8')))
  } catch {
    return {}
  }
}

/** 账号被删后清掉落盘清单里它的键、并丢掉内存里的探测缓存（按 env 哈希分键，删账号是低频操作，整体清掉最简单）。 */
export function pruneModelCatalog(liveAccountIds: readonly string[]): void {
  try {
    const all = readCatalog()
    const stale = staleCatalogKeys(all, new Set(liveAccountIds))
    if (stale.length) {
      for (const k of stale) delete all[k]
      fs.writeFileSync(catalogPath(), JSON.stringify(all, null, 2))
    }
  } catch (e) {
    console.warn('[agentChat] 清理已删账号的模型清单缓存失败（不影响使用）', e)
  }
  resetCodexModelsCache()
}

export function writeCatalog(cliId: string, models: { id: string; label: string }[]): void {
  try {
    const all = readCatalog()
    all[cliId] = { at: Date.now(), models }
    fs.writeFileSync(catalogPath(), JSON.stringify(all, null, 2))
  } catch (e) {
    console.warn('[agentChat] 模型清单写不下去（不影响会话）', e)
  }
}
