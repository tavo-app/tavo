// plugin_install_local 的宿主接线：把 pluginInstallLocal.ts 的注入点接到真实的 Electron / 插件宿主。编排与测试在 pluginInstallLocal.ts。
// 真实弹框与落盘由真实实例验收（scripts/verify-plugin-install-local.mjs）。
import { app, BrowserWindow, dialog } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { applicationHome } from '../appHome.ts'
import { guardDir } from '../fileAccess/fsGuard'
import { listPlugins, userPluginsDir } from './plugins'
import { withPluginPackageMutation } from './pluginHost'
import { invalidatePluginAuthorization } from './pluginAuthorization'
import { replacePluginDirectory } from './pluginReplace.ts'
import { recordInstalledAuthored } from './pluginAuthored.ts'
import { emitPluginChanged } from './pluginChangeHub.ts'
import { createInstallLimiter } from './pluginInstallLimiter.ts'
import { createInstallLocal } from './pluginInstallLocal.ts'
import { t } from '../i18n.ts'

const limiter = createInstallLimiter()
const DIALOG_TIMEOUT_MS = 8 * 60 * 1000 // 必须小于 eas-mcp.mjs 里 LONG_WAITS 的 15 分钟，让「没人回应」由我们先判、AI 才读得到一句人话

// 只给验收（与 mcpBridge 的 legacyInvokeCtx 同一个门：EAS_VERIFY=1 且未打包）：隔离实例里没有前台窗口、也没人点原生框，
// 所以由脚本经文件喂「按钮序号」，并把每次要弹的框内容逐行记下来供断言。正式包里这两个环境变量完全无效。
const verifyMode = (): boolean => process.env.EAS_VERIFY === '1' && !app.isPackaged && !!process.env.EAS_VERIFY_INSTALL_ANSWERS
function scriptedDialog(spec: { title: string; message: string; detail: string; buttons: string[]; defaultId: number; cancelId: number }): { response: number } | null {
  // 两个文件都在门里读：调用方已判过 verifyMode()，这里再判一次，免得以后有人在门外调它（正式包里 EAS_VERIFY_DIALOG_LOG 也不许写文件）
  if (!verifyMode()) return null
  if (process.env.EAS_VERIFY_DIALOG_LOG) fs.appendFileSync(process.env.EAS_VERIFY_DIALOG_LOG, JSON.stringify(spec) + '\n')
  let answers: number[] = []
  try { answers = JSON.parse(fs.readFileSync(process.env.EAS_VERIFY_INSTALL_ANSWERS!, 'utf8')) as number[] } catch { /* 没有答案 = 没人回应 */ }
  const next = answers.shift()
  try { fs.writeFileSync(process.env.EAS_VERIFY_INSTALL_ANSWERS!, JSON.stringify(answers)) } catch { /* 忽略 */ }
  return next === undefined ? null : { response: next }
}

let impl: ReturnType<typeof createInstallLocal> | undefined
function get(): ReturnType<typeof createInstallLocal> {
  return (impl ??= createInstallLocal({
    guardDir: (p) => { const g = guardDir(p); return g.ok ? { ok: true, path: g.path } : { ok: false, error: g.error } },
    stageParent: path.join(app.getPath('userData'), 'plugin-authored-staging'),
    denyUnder: [path.join(applicationHome(), '.eas')],
    userPluginsDir: userPluginsDir(),
    installedPlugins: () => listPlugins().filter((p) => p.cli === 'eas').map((p) => ({ name: p.name, builtin: p.builtin, authored: p.authored, authoredModified: p.authoredModified })),
    hasWindow: () => { if (verifyMode()) return true; const w = BrowserWindow.getFocusedWindow(); return !!w && !w.isDestroyed() && w.isVisible() && !w.isMinimized() },
    showDialog: async (spec, signal) => {
      if (verifyMode()) return scriptedDialog(spec)
      const win = BrowserWindow.getFocusedWindow()
      if (!win || win.isDestroyed()) return null
      try {
        const r = await dialog.showMessageBox(win, { type: 'question', title: spec.title, message: spec.message, detail: spec.detail, buttons: spec.buttons, defaultId: spec.defaultId, cancelId: spec.cancelId, noLink: true, signal })
        return win.isDestroyed() ? null : { response: r.response }
      } catch { return null } // 被 signal 中止（超时）
    },
    // removeCredentials=true（2026-11-28 终审）：手装的包覆盖同名插件 = 换了一个人写的代码，旧副本下授权过的目录、存过的密钥一律清掉，
    // 不让新包按「同一路径」继承（设置沿用规则见 03b「插件升级后设置沿用」）。新装（没有同名的）时删不到任何东西
    mutate: (name, fn) => withPluginPackageMutation(name, async () => true, () => { invalidatePluginAuthorization(name, true); fn() }),
    replaceDir: replacePluginDirectory,
    record: recordInstalledAuthored,
    emitChanged: (name, kind) => emitPluginChanged({ id: 'eas:' + name, kind }),
    tr: t, limiter, timeoutMs: DIALOG_TIMEOUT_MS
  }))
}

export function handlePluginInstallLocal(args: unknown, ctx: { agentSessionId?: string }): ReturnType<ReturnType<typeof createInstallLocal>> { return get()(args, ctx) }
