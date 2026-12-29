// 打包前保证要进安装包 licenses/ 的文件都在（`npm run dist` / `dist:ci` 的第一步）。只装文件，不启动 Electron。
// 新版 electron 不再在 npm ci 时下载运行文件，而安装包里的 Electron / Chromium 许可原文取自它的 dist 目录：
// 缺了 electron-builder 只打一行「file source doesn't exist」、照样出包（0.8.0 预跑时两个平台都漏了）。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
const need = pkg.build.extraResources.filter((e) => e.to?.startsWith('licenses/')).map((e) => e.from)
const missing = () => need.filter((f) => !(fs.statSync(path.join(ROOT, f), { throwIfNoEntry: false })?.size > 0))

if (!need.length) { console.error('[electron-dist] ✗ package.json 的 extraResources 里没有 Electron 的许可文件'); process.exit(1) }
// install.js 自己核对 npm 包内 checksums.json 的哈希；已装好会直接退出
for (let i = 0; i < 3 && missing().length; i++) spawnSync(process.execPath, [path.join(ROOT, 'node_modules/electron/install.js')], { cwd: ROOT, stdio: 'inherit' })
const left = missing()
if (left.length) { console.error(`[electron-dist] ✗ 缺 ${left.join('、')}（安装包会漏掉许可原文）`); process.exit(1) }
console.log(`[electron-dist] ✓ ${need.map((f) => path.basename(f)).join('、')}`)
