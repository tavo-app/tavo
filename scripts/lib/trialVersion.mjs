// 本机体验包的版本号：package.json 写 `0.7.2-trial.20261221`，系统的 Info.plist 只认数字三段。
// 打包脚本、岛辅助程序、验包都从这里取，别各写一份正则。界面上怎么显示见 src/shared/buildVersion.ts。
//   node scripts/lib/trialVersion.mjs [版本]   → 两行：Info.plist 该写的三段；体验包的日期（正式版是空行）
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'

/** 不是 x.y.z 也不是 x.y.z-trial.<日期> 的直接抛：发版前就该拦下 */
export function parseVersion(version) {
  const m = /^(\d+\.\d+\.\d+)(?:-trial\.(\d{8}))?$/.exec(version)
  if (!m) throw Error('package.json version 不是 x.y.z（或体验包的 x.y.z-trial.<日期>）：' + version)
  return { base: m[1], trial: m[2] ?? null }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { base, trial } = parseVersion(process.argv[2] ?? JSON.parse(fs.readFileSync('package.json', 'utf8')).version)
  console.log(base + '\n' + (trial ?? ''))
}
