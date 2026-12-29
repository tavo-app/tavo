// 工具 plugin_check 的宿主侧薄壳：校验目录在已登记项目内 → 收集已有插件名 → 调纯函数 checkDraft。只读。
// 纯逻辑与测试在 pluginCheck.ts；这里碰 electron（guardDir / listPlugins），所以不单测，由真实实例验证（见设计稿 T5）。
import { guardDir } from '../fileAccess/fsGuard'
import { listPlugins } from './plugins'
import { checkDraft } from './pluginCheck.ts'

type Out = { ok: true; data: unknown } | { ok: false; error: string }

export function handlePluginCheck(args: unknown): Out {
  const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>
  const dir = typeof a.dir === 'string' ? a.dir.trim() : ''
  if (!dir) return { ok: false, error: '缺 dir：草稿目录的绝对路径（一般是 <项目>/.eas/plugin-drafts/my-xxx）' }
  // 目录必须落在已登记的项目里（realpath 之后再判，符号链接绕不出去）
  const g = guardDir(dir)
  if (!g.ok) return { ok: false, error: `草稿目录不在任何已登记的项目内：${g.error}` }
  const taken = new Set(listPlugins().map((p) => p.id.replace(/^eas:/, '').toLowerCase()))
  return { ok: true, data: checkDraft(g.path, { takenNames: taken }) }
}
