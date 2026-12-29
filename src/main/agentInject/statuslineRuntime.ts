// statusline 转发器的安装/卸载：碰硬盘和 electron 的那一半。
// **规划逻辑全在 statuslineInstall.ts**（纯函数、有单测）——
// 这里只负责读写 ~/.claude/settings.json（经 userConfigFile.ts：读不懂不写、原子写、写前留底）和注册 IPC。
//
// 分成两个文件是硬要求：node --test 直接跑 .ts，一旦文件里 import 了 electron，
// 整个测试文件都加载不起来（tidyOrder.ts 立的规矩）。

import { guardedHandle } from '../ipcGuard'
import { app } from 'electron'
import {
  planInstall,
  planUninstall,
  planStatuslineRefresh,
  wrapperCommand,
  ownsStatusline,
  withoutStaleMarker,
  type StatusLineCfg
} from './statuslineInstall'
import { readUserConfig, writeUserConfig, describeConfigProblem, type ConfigObject } from './userConfigFile.ts'
import type { JsonRead } from '../atomicFile.ts'
import { t } from '../i18n.ts'
import fs from 'fs'
import path from 'path'

const settingsFile = (): string => path.join(app.getPath('home'), '.claude', 'settings.json')

/** hook 用的 node 解释器：绝对路径候选 + process.execPath 兜底。
 *  和 session.ts 的 nodeBinForHook 同一个理由 —— 不能祈祷 PATH 里有 node
 *  （statusline 由 Claude Code 起，它的 PATH 不受我们控制）。
 *  兜底到 process.execPath（应用自己的可执行文件；Windows 一律如此）时命令里必须带 ELECTRON_RUN_AS_NODE=1，见 statuslineInstall.wrapperCommand */
function nodeBin(): string {
  const cands = process.platform === 'win32' ? [] : ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node']
  for (const c of cands) {
    try {
      if (fs.existsSync(c)) return c
    } catch {
      /* 下一个 */
    }
  }
  return process.execPath
}

/** 我们这一层现在该长什么样（解释器是应用自己的可执行文件时带上让它当 node 跑的环境变量） */
function currentWrapper(wrapped: string): string {
  const bin = nodeBin()
  return wrapperCommand(bin, scriptPath(), wrapped, { runAsNode: bin === process.execPath })
}

/** 转发脚本的绝对路径。打包后在 resources 里，开发时在仓库里。 */
function scriptPath(): string {
  const packed = path.join(process.resourcesPath ?? '', 'agent-hooks', 'eas-statusline.mjs')
  if (fs.existsSync(packed)) return packed
  return path.join(app.getAppPath(), 'resources', 'agent-hooks', 'eas-statusline.mjs')
}

/** 读 settings.json：不在 / 读懂了 / 读不懂（userConfigFile.ts）。**读不懂绝不当成空对象写回去**（2026-11-30 第二轮审查 S-7，旧账：
 *  以前解析失败返回 {}，手改多了个逗号时打开状态栏，整份配置被写成只剩 statusLine，permissions.deny、env 全丢） */
function readSettings(): JsonRead<ConfigObject> {
  return readUserConfig(settingsFile())
}

/** 原子写 + 写前留底（userConfigFile.ts）。snapshot = 改名迁移本轮的号（本轮第一次写之前另留一份带号的原件） */
function writeSettings(next: Record<string, unknown>, o: { snapshot?: string } = {}): boolean {
  try {
    writeUserConfig(settingsFile(), JSON.stringify(next, null, 2), o)
    return true
  } catch (e) {
    console.error('[statusline] 写配置失败', e)
    return false
  }
}

/** 读不懂时回给设置页的结果：不写、带一句给用户看的原因 */
function unreadable(r: Extract<JsonRead<ConfigObject>, { state: 'bad' }>): { ok: false; changed: false; reason: string; error: string } {
  const error = describeConfigProblem(settingsFile(), r.why, app.getPath('home'))
  return { ok: false, changed: false, reason: error, error }
}

export function statuslineStatus(): { installed: boolean; wrapped: string | null } {
  const r = readSettings()
  const cur = r.state === 'ok' ? (r.value.statusLine as StatusLineCfg | undefined) : undefined
  // 「装着」= 带标记而且命令还是我们的转发器；只剩标记、命令被换掉的不算（S-2 同源）
  return {
    installed: ownsStatusline(cur),
    wrapped: ownsStatusline(cur) && typeof cur?._easWrapped === 'string' ? cur._easWrapped : null
  }
}

/** 启动时刷新状态栏转发器（2026-11-30 改名后从 Eas-Term.app 搬到 TAVO.app，旧包一删用户的状态栏就坏了）：规划全在
 *  statuslineInstall.planStatuslineRefresh——命令里已经不是我们的转发器就不碰（带不带标记都一样），是的话只做路径替换，
 *  外加把「应用主程序当解释器、没带 ELECTRON_RUN_AS_NODE」的旧账写法补上。读不懂的配置不碰。
 *  **只由正式包启动时调**（renameMigrationRuntime.ts）：开发 / 验收实例不许把用户的全局配置指到开发目录。snapshot 见 writeSettings */
export function refreshStatuslineIfStale(o: { snapshot?: string } = {}): boolean {
  const r = readSettings()
  if (r.state !== 'ok') return false
  const next = planStatuslineRefresh(r.value.statusLine as StatusLineCfg | undefined, {
    resourcesDir: process.resourcesPath ?? '',
    execPath: process.execPath,
    scriptPath: scriptPath()
  })
  if (!next) return false
  return writeSettings({ ...r.value, statusLine: next }, o)
}

export function registerStatuslineHandlers(): void {
  guardedHandle('statusline:status', () => statuslineStatus())

  guardedHandle('statusline:install', () => {
    const r = readSettings()
    if (r.state === 'bad') return unreadable(r)
    const s = r.state === 'ok' ? r.value : {}
    // 只剩标记、命令已经被换掉的：按没装过对待，包住他现在的命令（不拿旧标记里的 _easWrapped 顶掉它）
    const cur = withoutStaleMarker(s.statusLine as StatusLineCfg | undefined)
    // 原命令只在「还没被我们包过」时才从 command 取 —— 已经包过的话，
    // command 是我们自己那层，拿它当原命令会把包装层套进去
    const original = ownsStatusline(cur) ? '' : (cur?.command ?? '')
    const plan = planInstall(cur, currentWrapper(original || (cur?._easWrapped as string) || ''), original)
    if (!plan.next) return { ok: true, changed: false, reason: t('settings.statusline.upToDate') }
    const ok = writeSettings({ ...s, statusLine: plan.next })
    return { ok, changed: ok, reason: plan.reason }
  })

  guardedHandle('statusline:uninstall', () => {
    const r = readSettings()
    if (r.state === 'bad') return unreadable(r)
    const s = r.state === 'ok' ? r.value : {}
    const plan = planUninstall(withoutStaleMarker(s.statusLine as StatusLineCfg | undefined))
    if (!plan.changed) return { ok: true, changed: false, reason: t('settings.statusline.notOurs') }
    const next = { ...s }
    if (plan.next === undefined) delete next.statusLine
    else next.statusLine = plan.next
    const ok = writeSettings(next)
    return { ok, changed: ok, reason: '已还原用户原有的 statusline' }
  })
}
