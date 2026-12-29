// Claude Code 插件自带的 skill：只读扫一遍，给「冲突」页参与比较（2026-12-21）。
// 它们和用户自己的 skill 一起进模型的清单，漏掉它们就解释不了「为什么总选错」；但在这里改不了，只能停用插件。
// 不 import electron：home 由调用方传，单测用真实临时目录。**绝不写插件目录**（纪律见 plugins/plugins.ts 文件头）。
import fs from 'fs'
import path from 'path'
import type { SkillInfo } from '../../shared/types'
import { scanSkillDir } from './scan.ts'

const readJson = (p: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(fs.readFileSync(p, 'utf8')) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  } catch { return {} }
}
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** 名字带插件前缀（`superpowers:brainstorming`），和模型看到的一致 */
export function scanPluginSkills(home: string): SkillInfo[] {
  const base = path.join(home, '.claude')
  const enabled = rec(readJson(path.join(base, 'settings.json')).enabledPlugins)
  const out: SkillInfo[] = []
  const seen = new Set<string>()
  for (const [key, installs] of Object.entries(rec(readJson(path.join(base, 'plugins', 'installed_plugins.json')).plugins))) {
    if (enabled[key] === false || !Array.isArray(installs)) continue
    const plugin = key.split('@')[0]
    for (const it of installs) {
      const { installPath, scope } = rec(it)
      // 项目级安装只在那个项目里生效，这里没有项目上下文，不算进来（宁可少报）
      if (typeof installPath !== 'string' || !path.isAbsolute(installPath) || (scope !== undefined && scope !== 'user')) continue
      const scan = scanSkillDir(path.join(installPath, 'skills'))
      if (!scan.ok) continue
      for (const s of scan.skills) {
        const name = `${plugin}:${s.name}`
        if (seen.has(name)) continue
        seen.add(name)
        out.push({ ...s, name })
      }
    }
  }
  return out
}
