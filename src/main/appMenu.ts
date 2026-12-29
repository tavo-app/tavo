import type { MenuItemConstructorOptions } from 'electron'
import type { I18nKey } from '../shared/i18n/index.ts'

export type MenuCommand = 'settings'

export function appMenuTemplate(o: {
  appName: string
  t: (k: I18nKey) => string
  firstRunOpen: boolean
  onCommand: (c: MenuCommand) => void
  openManual: () => void
  openChangelog: () => void
}): MenuItemConstructorOptions[] {
  const { t } = o
  return [
    {
      label: o.appName,
      submenu: [
        { role: 'about', label: t('menu.about') },
        { type: 'separator' },
        { id: 'app-settings', label: t('menu.settings'), enabled: !o.firstRunOpen, click: () => o.onCommand('settings') },
        { type: 'separator' },
        { role: 'hide', label: t('menu.hide') },
        { role: 'hideOthers', label: t('menu.hideOthers') },
        { role: 'unhide', label: t('menu.unhide') },
        { type: 'separator' },
        { role: 'quit', label: t('menu.quit') }
      ]
    },
    {
      label: t('menu.edit'),
      submenu: [
        { role: 'undo', label: t('menu.undo') },
        { role: 'redo', label: t('menu.redo') },
        { type: 'separator' },
        { role: 'cut', label: t('menu.cut') },
        { role: 'copy', label: t('menu.copy') },
        { role: 'paste', label: t('menu.paste') },
        { role: 'selectAll', label: t('menu.selectAll') }
      ]
    },
    {
      label: t('menu.view'),
      submenu: [
        { role: 'reload', label: t('menu.reload') },
        { role: 'toggleDevTools', label: t('menu.devTools') },
        { type: 'separator' },
        { role: 'togglefullscreen', label: t('menu.fullscreen') }
      ]
    },
    {
      label: t('menu.window'),
      submenu: [
        { role: 'minimize', label: t('menu.minimize') },
        { role: 'zoom', label: t('menu.zoom') }
      ]
    },
    {
      // 官网手册与更新日志按界面语言开对应版本（英文页在 /en/ 下，地址在 index.ts 的 siteUrl）
      label: t('menu.help'),
      role: 'help',
      submenu: [
        { label: t('menu.manual'), click: () => o.openManual() },
        { label: t('menu.changelog'), click: () => o.openChangelog() }
      ]
    }
  ]
}
