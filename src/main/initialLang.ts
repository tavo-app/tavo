// 首次决定界面语言（2026-09-29 英文适配上线时定的规矩）：
//
// - **老用户升级上来 → 中文。** 英文适配之前的版本都是中文界面；不少中文用户的系统语言是英文
//   （开发者尤其多），「跟随系统」会让他们一升级界面和 AI 回答突然全变英文。
// - **全新安装 → 跟随系统。**
//
// 「是不是老用户」不看 prefs.json 在不在 —— 没改过任何开关的人根本没有这个文件。
// 看应用自己写的数据文件：用过就一定有项目列表或画布存档。
// 决定只做一次，当场写进 prefs.json：以后新用户也会有这些文件，不写下来的话下次启动会被误判成老用户。
import fs from 'fs'
import path from 'path'
import type { LangPref } from '../shared/i18n/index.ts'

/** 用过英文适配之前版本的痕迹 */
export const LEGACY_MARKERS = ['projects.json', 'canvas.json'] as const

/**
 * 未打包的验收 / 冒烟实例（scripts/verify-*.mjs 带 EAS_VERIFY=1）没写语言时一律中文（正式包由 prefs.ts 传空 env，不走这条；
 * 打包冒烟 scripts/smoke.mjs 的中文来自它自己播种的 prefs.json）：
 * 那些脚本按中文界面文字找按钮（「设置」「隐私与扩展」…），而 Windows CI 的系统语言是英文，
 * 跟随系统就会整片找不到元素。要测英文的脚本（verify-i18n-*）会在 prefs 里显式写 lang。
 */
export function decideInitialLang(
  userData: string,
  exists: (p: string) => boolean = fs.existsSync,
  env: Record<string, string | undefined> = process.env
): LangPref {
  if (env.EAS_VERIFY === '1' || env.EAS_SMOKE === '1') return 'zh'
  return LEGACY_MARKERS.some((f) => exists(path.join(userData, f))) ? 'zh' : 'system'
}

/**
 * prefs.json 坏了（写到一半 / 被截断，2026-11-25 首启 0 期 S1）时，从剩下的文字里把语言救回来：找 `"lang": "system" | "zh" | "en"`。
 * 语言多半写在前面、还在剩下的那截里；救不回来，一开软件界面就可能换了一种语言。
 * 只认这三个值、而且值后面的引号要在（截在值中间的不算）；同一份文字里出现两种说法（比如嵌在别的字段里）就不猜。
 * 救不回返回 null，交回 decideInitialLang 的老规矩。
 */
export function salvageLang(text: string | null): LangPref | null {
  if (!text) return null
  const found = new Set<string>()
  for (const m of text.matchAll(/"lang"\s*:\s*"(system|zh|en)"/g)) found.add(m[1])
  return found.size === 1 ? ([...found][0] as LangPref) : null
}
