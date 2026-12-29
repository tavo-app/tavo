// 连接表 IPC（Task 13）：把 basesIpcCore 接到 guardedHandle 上。逻辑都在 core 里，这里只做 electron 相关的接线。
// wiki:index* 五个通道由 Task 8 的 registerIndexJobHandlers 注册，这里不重复注册。
import { app, dialog, shell } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'

import { guardedHandle } from '../ipcGuard'
import { t } from '../i18n.ts'
import type { IndexJobManager } from './indexJob.ts'
import { nodeIndexIO, INDEX_DIR } from './indexer.ts'
import { nodePolicyFs } from './policyFs.ts'
import { readBases, removeBase, tryAddBase, updateBase } from './paths'
import { realFsProbe } from './bases.ts'
import { createBasesCore, detectObsidian, readObsidianConfig } from './basesIpcCore.ts'
import { createWikiRootGate } from './rootGate.ts'
import { verifyObsidianSeam, verifyPickOverride } from './verifyPick.ts'

/** Obsidian 的库登记文件：appData 就是各平台的应用数据目录（macOS ~/Library/Application Support、Windows %APPDATA%、Linux ~/.config）。
 *  Flatpak / Snap 装的版本在别处——找不到就按「不存在」处理。 */
function obsidianConfigPath(): string | null {
  try { return path.join(app.getPath('appData'), 'obsidian', 'obsidian.json') } catch { return null }
}

function obsidianInstalled(): boolean | null {
  const seam = verifyObsidianSeam(process.env, app.isPackaged)
  if (seam?.installed !== undefined) return seam.installed
  return detectObsidian({
    platform: process.platform,
    protocolHandler: typeof app.getApplicationNameForProtocol === 'function' ? () => app.getApplicationNameForProtocol('obsidian://') : undefined,
    exists: (p) => fs.existsSync(p),
    home: os.homedir()
  })
}

export function registerBasesHandlers(opts: {
  rootGate: { allowed(p: string): boolean }
  jobs: IndexJobManager
}): void {
  const obsidianGate = createWikiRootGate({ guardDir: () => ({ ok: false }) })
  const core = createBasesCore({
    store: { readBases, tryAddBase, updateBase, removeBase },
    rootGate: opts.rootGate,
    obsidianGate,
    probe: realFsProbe,
    jobs: opts.jobs,
    io: nodeIndexIO,
    policyFs: nodePolicyFs(),
    openExternal: async (url) => {
      const seam = verifyObsidianSeam(process.env, app.isPackaged)
      if (seam && url.startsWith('obsidian:')) { // 验收：只记录，绝不拉起真 Obsidian
        if (seam.log) fs.appendFileSync(seam.log, url + '\n')
        return
      }
      await shell.openExternal(url)
    },
    obsidianInstalled,
    obsidianConfig: () => {
      const seam = verifyObsidianSeam(process.env, app.isPackaged)
      return readObsidianConfig(seam?.configPath !== undefined ? seam.configPath : obsidianConfigPath())
    },
    hasIndexDir: (root) => {
      try { return fs.statSync(path.join(root, INDEX_DIR)).isDirectory() } catch { return false }
    },
    caseInsensitive: process.platform === 'darwin' || process.platform === 'win32'
  })

  // 渲染层视图带绝对路径（做「在访达中显示」/悬停提示）；绝不能把它发给模型
  guardedHandle('wiki:bases', () => core.listBases())

  guardedHandle('wiki:pickObsidian', async () => {
    // 验收替身（EAS_VERIFY=1 且未打包才生效，见 verifyPick.ts）：结果照样进路径门
    const seam = verifyPickOverride(process.env, app.isPackaged, (p) => fs.readFileSync(p, 'utf8'))
    if (seam !== undefined) { obsidianGate.remember(seam); return seam }
    const r = await dialog.showOpenDialog({
      title: t('dialogs.wiki.pickObsidian'),
      properties: ['openDirectory'],
      buttonLabel: t('dialogs.wiki.pickObsidianBtn')
    })
    const chosen = r.canceled ? null : (r.filePaths[0] ?? null)
    obsidianGate.remember(chosen)
    return chosen
  })

  guardedHandle('wiki:addBase', (_e, a: unknown) => {
    if (typeof a !== 'object' || a === null) return { ok: false, reason: 'badArgs' }
    return core.addBase(a as Parameters<typeof core.addBase>[0])
  })
  guardedHandle('wiki:updateBase', (_e, id: unknown, patch: unknown) => core.updateBase(id, patch))
  guardedHandle('wiki:removeBase', (_e, id: unknown) => core.removeBase(id))
  guardedHandle('wiki:openInObsidian', (_e, id: unknown) => core.openInObsidian(id))
  guardedHandle('wiki:overview', (_e, id: unknown) => core.overview(id))
  guardedHandle('wiki:rebuildIndex', (_e, id: unknown) => core.rebuildIndex(id))
}
