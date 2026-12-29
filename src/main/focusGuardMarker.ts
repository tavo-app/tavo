import { app } from 'electron'
import path from 'node:path'
/** open 替身（pty.ts 的 shim）看这个标记文件：专注模式开着时，开文件 / 开应用一律带 -g（后台打开，不抢前台）。
 *  单独一个小模块是为了 pty.ts 能引到它，又不和 island / prefs 绕成环。 */
export const focusMarkerFile = (): string => path.join(app.getPath('userData'), 'focus-guard.on')
