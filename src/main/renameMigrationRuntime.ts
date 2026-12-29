// 改名 TAVO（2026-11-30）后第一次以新包启动时要接上的两件事。只在正式包里跑（index.ts 在首启确认之后延迟调用）：
//
// 1. **用户全局配置里指向旧包的路径**：状态栏转发器（~/.claude/settings.json 的 statusLine）与知识钩子
//    （Claude settings.json / ~/.codex/hooks.json）的命令里写着 .app 里脚本的绝对路径。新包叫 TAVO.app，
//    旧的 Eas-Term.app 一删，用户在任何终端里的状态栏和钩子就一起坏。这里只改**命令里还在调我们随包脚本**的那几条
//    （带不带标记都一样；命令被用户换掉了就不碰），而且只做路径替换（第二轮审查 S-2，规划在 statuslineInstall / knowledgeHookPlan）；
//    读不懂的配置不碰；原子写，写之前照旧备份，本轮第一次写之前另留一份带号的原件。全局 MCP 表**不在这里改**：启动时不替换全局服务表是 mcpBridge.setupAgents 的既有规矩
//    （里面可能有用户自己的放行 / 拒绝名单），内置能力本来就按会话注入，不靠全局表。
// 2. **还留着的旧 Eas-Term.app**：问一次要不要移到废纸篓（legacyApp.ts 认包、这里弹框）。选「先留着」就不再问。
//
// 开发 / 验收实例一律不跑：它们的脚本路径指向开发目录，写进用户真实的全局配置就把用户的状态栏指到了一个会被删掉的临时构建。
import { app, dialog, shell } from 'electron'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { refreshStatuslineIfStale } from './agentInject/statuslineRuntime'
import { refreshInstalledHooks } from './agentInject/agentHook'
import { bundleOfExec, findLegacyApp, legacyAppCandidates, legacyHolderRunning, parsePromptState, shouldPrompt, shouldRunRenameMigration } from './legacyApp.ts'
import { mainWindow } from './island/island'
import { tm } from '../shared/i18n/current.ts'
import { t } from './i18n.ts'

export function runRenameMigration(): void {
  // 只在装进「应用程序」里运行时才做：从 dmg 直接双击、下载文件夹或临时目录里的包，把用户在所有终端里的
  // 状态栏 / 钩子指过去，包一挪走就全坏（2026-11-30 签名包验收时发现：Electron 的 app.getPath('home') 不跟 HOME 环境变量，
  // 临时目录里的测试包读写的是真实家目录）。旧包提示也过同一道闸（第二轮审查：在安装盘里直接双击 TAVO 也会问，
  // 一回车就把唯一装好的旧版扔进废纸篓）
  if (!shouldRunRenameMigration(app.isPackaged, bundleOfExec(process.execPath), app.getPath('home'))) return
  refreshGlobalPaths()
  void promptLegacyAppRemoval().catch((e) => console.warn('[rename] 旧包提示失败（不影响使用）', e instanceof Error ? e.message : e))
}

/** 拿不到单实例锁、马上要退出时调（index.ts，在 app ready 之前）：占着锁的如果是旧的 Eas-Term，先告诉用户退出它再开 TAVO。
 *  两个包内部名字相同、共用一把锁，不说的话 TAVO 一闪就没、前台换成旧窗口，用户以为新版坏了。
 *  只在 Mac 正式包里查；showErrorBox 是 Electron 里唯一能在 ready 之前弹的框；任何一步出错就安静退出（老行为） */
export function warnIfLegacyHoldsLock(): void {
  if (!app.isPackaged || process.platform !== 'darwin') return
  try {
    const ps = execFileSync('/bin/ps', ['-axo', 'comm='], { encoding: 'utf8', timeout: 2000 })
    if (!legacyHolderRunning(ps, bundleOfExec(process.execPath))) return
    dialog.showErrorBox(t('dialogs.legacyApp.runningTitle'), t('dialogs.legacyApp.runningBody'))
  } catch {
    /* 查不了就不提示，照老样子退出 */
  }
}

function refreshGlobalPaths(): void {
  // 本轮的号：状态栏和知识钩子先后写同一个 ~/.claude/settings.json，每个文件只在本轮第一次写之前留一份带号的原件
  // （<文件>.eas-backup-<号>，userConfigFile.ts）——单槽 .eas-backup 会被第二次写冲成「状态栏改过的版本」（第二轮审查 S-5）
  const snapshot = String(Date.now())
  try {
    if (refreshStatuslineIfStale({ snapshot })) console.log('[rename] 状态栏转发器的路径已更新到当前安装位置')
  } catch (e) {
    console.warn('[rename] 更新状态栏路径失败（原样留着）', e instanceof Error ? e.message : e)
  }
  try {
    const n = refreshInstalledHooks({ snapshot }).length
    if (n) console.log('[rename] 知识钩子的路径已更新（' + n + ' 处）')
  } catch (e) {
    console.warn('[rename] 更新知识钩子路径失败（原样留着）', e instanceof Error ? e.message : e)
  }
}

async function promptLegacyAppRemoval(): Promise<void> {
  if (process.platform !== 'darwin') return
  const stateFile = path.join(app.getPath('userData'), 'legacy-app-prompt.json')
  let raw: string | null = null
  try {
    raw = fs.readFileSync(stateFile, 'utf8')
  } catch {
    /* 没问过 */
  }
  if (!shouldPrompt(parsePromptState(raw))) return
  const legacy = findLegacyApp({
    candidates: legacyAppCandidates(os.homedir()),
    currentBundle: bundleOfExec(process.execPath),
    realpath: (p) => fs.realpathSync(p),
    readPlist: (b) => fs.readFileSync(path.join(b, 'Contents', 'Info.plist'), 'utf8')
  })
  if (!legacy) return
  const win = mainWindow()
  const opts = {
    type: 'question' as const,
    buttons: [tm('dialogs.legacyApp.trash'), tm('dialogs.legacyApp.keep')],
    // 默认（回车）是「先留着」：移废纸篓是要用户想清楚再点的那个
    defaultId: 1,
    cancelId: 1,
    message: tm('dialogs.legacyApp.message'),
    detail: tm('dialogs.legacyApp.detail', { path: legacy })
  }
  const { response } = win && !win.isDestroyed() ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
  if (response !== 0) {
    try {
      fs.writeFileSync(stateFile, JSON.stringify({ dismissedAt: Date.now() }))
    } catch {
      /* 记不下来下次再问一次，不要紧 */
    }
    return
  }
  try {
    await shell.trashItem(legacy)
    console.log('[rename] 旧的 Eas-Term.app 已移到废纸篓')
  } catch (e) {
    // 系统给的原因多半是英文，放进详情，不拼进正文
    const reason = e instanceof Error ? e.message : String(e)
    const fail = { type: 'warning' as const, buttons: [tm('dialogs.legacyApp.ok')], message: tm('dialogs.legacyApp.trashFailed'), detail: reason }
    if (win && !win.isDestroyed()) await dialog.showMessageBox(win, fail)
    else await dialog.showMessageBox(fail)
  }
}
