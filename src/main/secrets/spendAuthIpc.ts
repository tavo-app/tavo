// 付费授权的 IPC（渲染层的确认卡调用）。口令只在这里校验，不进任何会话 / 日志。
// 一律 guardedHandle：只认工作台主 frame（插件面板 / 网页 guest 调不了，否则它们能暴力试口令或替用户开授权窗口）。
import { app, BrowserWindow, dialog } from 'electron'
import { t } from '../i18n.ts'
import { guardedHandle } from '../ipcGuard.ts'
import path from 'node:path'
import { setSpendGate } from './spendGate.ts'
import { createSpendAuth, type SpendAuth } from './spendAuth.ts'

let instance: SpendAuth | null = null
/** 全应用唯一一份（授权窗口是用户这个人的，不分对话） */
export function spendAuth(): SpendAuth {
  return (instance ??= createSpendAuth({ file: path.join(app.getPath('userData'), 'spend-auth.json') }))
}

export function registerSpendAuthHandlers(): void {
  setSpendGate(spendAuth()) // 付费闸门接线（没接线 = 一律拦）
  guardedHandle('spendAuth:status', () => spendAuth().status())
  guardedHandle('spendAuth:setup', (_e, code: unknown) => spendAuth().setup(code))
  guardedHandle('spendAuth:authorize', (_e, code: unknown, minutes: unknown) => spendAuth().authorize(code, minutes))
  guardedHandle('spendAuth:change', (_e, oldCode: unknown, newCode: unknown) => spendAuth().change(oldCode, newCode))
  // 重置口令（忘记口令）：必须经**主进程原生确认框**，页面里的脚本 / AI 点不了它；确认后删口令文件并撤销授权
  guardedHandle('spendAuth:reset', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender) ?? undefined
    const opts = { type: 'warning' as const, buttons: [t('settings.spend.resetCancel'), t('settings.spend.resetOk')], defaultId: 0, cancelId: 0, title: t('settings.spend.resetTitle'), message: t('settings.spend.resetMsg'), detail: t('settings.spend.resetDetail') }
    const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
    if (r.response !== 1) return { ok: false as const }
    spendAuth().reset()
    return { ok: true as const }
  })
  guardedHandle('spendAuth:revoke', () => { spendAuth().revoke() })
}
