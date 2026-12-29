// Mac 安装包的签名权限规则（2026-12-23）：谁能拿哪一项，只在这里写一次。signMac.js 按它签，notarize.js 签完按它核对。
//
// - allow-dyld-environment-variables：谁都不许有。有它，别的程序设一个 DYLD_INSERT_LIBRARIES 就能把代码塞进 TAVO
//   （0.7.2 实测塞得进去），而 TAVO 带着用户授过的麦克风等权限。产品里没有功能用它。
// - disable-library-validation（允许加载别家签名的库）：只有两个程序需要，其余不给：
//     主程序：1Password 填密码要加载 1Password 自己签名的 dylib（src/main/web/onePasswordSource.ts）；
//     omp（TAVO harness 引擎）：启动时把一个 ad-hoc 签名的 .node 释放到 ~/.omp/natives 再加载，没有这项引擎起不来（实测）。
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const DYLD = 'com.apple.security.cs.allow-dyld-environment-variables'
const LIBRARY = 'com.apple.security.cs.disable-library-validation'

/** 主程序之外、允许加载别家签名库的程序（相对 .app） */
const LIBRARY_LOADERS = ['Contents/Resources/omp/omp']

const mayLoadLibraries = (rel, mainExecutable) => rel === mainExecutable || LIBRARY_LOADERS.includes(rel)

/** items: [{ rel, entitlements: string[] }]；返回问题清单，空 = 合规 */
function entitlementProblems(items, mainExecutable) {
  const out = []
  for (const { rel, entitlements } of items) {
    if (entitlements.includes(DYLD)) out.push(`${rel} 带着 ${DYLD}：别的程序能借它注入代码`)
    const has = entitlements.includes(LIBRARY)
    const may = mayLoadLibraries(rel, mainExecutable)
    if (has && !may) out.push(`${rel} 带着 ${LIBRARY}，但不在允许名单里`)
    if (!has && may) out.push(`${rel} 缺 ${LIBRARY}：它要加载别家签名的库，少了会起不来`)
  }
  for (const rel of [mainExecutable, ...LIBRARY_LOADERS]) if (!items.some((i) => i.rel === rel)) out.push(`包里没找到 ${rel}`)
  return out
}

const MACHO = new Set(['cffaedfe', 'cefaedfe', 'cafebabe', 'cafebabf'])
function isMachO(file) {
  const fd = fs.openSync(file, 'r')
  try {
    const b = Buffer.alloc(4)
    return fs.readSync(fd, b, 0, 4, 0) === 4 && MACHO.has(b.toString('hex'))
  } finally { fs.closeSync(fd) }
}

/** 读出 .app 里每个原生程序 / 库签名时实际带的权限 */
function readEntitlements(appPath) {
  const items = []
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile() && isMachO(p)) {
        const xml = execFileSync('/usr/bin/codesign', ['-d', '--entitlements', '-', '--xml', p], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        items.push({ rel: path.relative(appPath, p), entitlements: [...xml.matchAll(/<key>([^<]+)<\/key>\s*<true\/>/g)].map((m) => m[1]) })
      }
    }
  }
  walk(path.join(appPath, 'Contents'))
  return items
}

/** 核对签好的 .app；不合规就抛，让打包失败 */
function assertEntitlements(appPath, productFilename) {
  const problems = entitlementProblems(readEntitlements(appPath), `Contents/MacOS/${productFilename}`)
  if (problems.length) throw new Error('[entitlements] 签名权限不合规：\n- ' + problems.join('\n- '))
  console.log('[entitlements] ✓ 每个程序的签名权限都在名单内')
}

module.exports = { DYLD, LIBRARY, LIBRARY_LOADERS, mayLoadLibraries, entitlementProblems, readEntitlements, assertEntitlements }
