// 「装给自己」确认框的文字（纯函数，零 electron）。两层：首屏三行白话（它能碰什么 / 没人审查过 / 可卸载），折叠的技术详情逐项核对。
// 安全评审 S4：必须逐字显示可执行的启动命令；**只做正向声明**，不写「不联网」「安全」这类静态扫描证明不了的话；环境变量只给键名不给值。
// 显示的提示词文字 = 装上后真正会进 AI 提示词的那份（过 sanitizeAuthoredText），而不是清单里的源文本。
import { DECL_LIMITS, sanitizeAuthoredText } from '../../shared/charter/pluginDecl.ts'
import type { T } from '../../shared/i18n/index.ts'
import type { StagedFile } from './pluginStage.ts'

export interface InstallPromptInput {
  name: string
  /** 暂存副本里读出的 plugin.json（原样，未清洗） */
  manifest: Record<string, unknown>
  files: StagedFile[]
  /** 已经有同名的自建插件，这次是替换 */
  replacing: boolean
}
export interface InstallPrompt {
  message: string
  /** 首屏：三到六行白话 */
  detail: string
  /** 技术详情（点「查看详情」后看） */
  details: string
  detailsMessage: string
  buttons: [string, string, string]
  detailsButtons: [string, string]
}

const FILE_LINES_MAX = 30
const rec = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined)
/** 给人看的名字 / 字符串：去控制字符与不可见格式符（RTL 等），不做别的清洗（技术详情要「逐字」） */
const visible = (s: unknown): string => String(s ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim()
const quoteArg = (a: string): string => (/[\s"'\\]/.test(a) || a === '' ? JSON.stringify(a) : a)

export function buildInstallPrompt(input: InstallPromptInput, t: T): InstallPrompt {
  const m = input.manifest
  const mcp = rec(m.mcp), remote = rec(m.remote), perms = rec(m.permissions)
  const displayName = sanitizeAuthoredText(m.displayName, 40) ?? input.name
  const origins = Array.isArray(remote?.approvedOrigins) ? (remote!.approvedOrigins as unknown[]).map(visible).filter(Boolean) : []
  const spends = m.spends
  const hasPanel = Array.isArray(m.panels) && m.panels.length > 0

  // ── 首屏 ──
  const caps: string[] = [t('dialogs.authored.capRuns')]
  if (perms?.project === true) caps.push(t('dialogs.authored.capProject'))
  if (origins.length) caps.push(t('dialogs.authored.capNetwork', { origins: origins.join(', ') }))
  if (spends === true) caps.push(t('dialogs.authored.capSpendsAll'))
  else if (Array.isArray(spends) && spends.length) caps.push(t('dialogs.authored.capSpends', { tools: spends.map(visible).join(', ') }))
  if (hasPanel) caps.push(t('dialogs.authored.capPanel'))
  const detail = [...caps, '', t('dialogs.authored.risk'), t('dialogs.authored.undo'), ...(input.replacing ? ['', t('dialogs.authored.replace')] : [])].join('\n')

  // ── 技术详情 ──
  const lines: string[] = []
  if (mcp && typeof mcp.command === 'string') {
    const args = Array.isArray(mcp.args) ? (mcp.args as unknown[]).map((a) => quoteArg(visible(a))) : []
    lines.push(t('dialogs.authored.detCommand', { cmd: [quoteArg(visible(mcp.command)), ...args].join(' ') }))
    const env = rec(mcp.env)
    lines.push(t('dialogs.authored.detEnv', { keys: env && Object.keys(env).length ? Object.keys(env).map(visible).join(', ') : t('dialogs.authored.detNone') }))
  }
  if (remote) lines.push(t('dialogs.authored.detOrigins', { origins: origins.length ? origins.join(', ') : t('dialogs.authored.detNone') }))
  // 装上后真正会进提示词的文字：只有 useWhen、route.when、guides[].when 三处（authored 档不放行 guide / cannotDo / notFor）
  const prompt: string[] = []
  const useWhen = sanitizeAuthoredText(m.useWhen, DECL_LIMITS.useWhen)
  if (useWhen) prompt.push(t('dialogs.authored.detPromptUse', { text: useWhen }))
  const routeWhen = sanitizeAuthoredText(rec(m.route)?.when, DECL_LIMITS.routeWhen)
  if (routeWhen) prompt.push(t('dialogs.authored.detPromptRoute', { text: routeWhen }))
  if (Array.isArray(m.guides)) for (const g of m.guides.slice(0, DECL_LIMITS.guides)) {
    const r = rec(g); const id = visible(r?.id); const when = sanitizeAuthoredText(r?.when, DECL_LIMITS.guideWhen)
    if (id && when) prompt.push(t('dialogs.authored.detPromptGuide', { id, text: when }))
  }
  lines.push('', t('dialogs.authored.detPrompt'), ...(prompt.length ? prompt : [t('dialogs.authored.detPromptNone')]))
  const shown = input.files.slice(0, FILE_LINES_MAX)
  lines.push('', t('dialogs.authored.detFiles', { n: input.files.length }), ...shown.map((f) => `  ${f.path}  (${f.sha256.slice(0, 8)}, ${f.size}B)`))
  if (input.files.length > shown.length) lines.push(t('dialogs.authored.detFilesMore', { n: input.files.length - shown.length }))

  return {
    message: t('dialogs.authored.message', { name: displayName, id: input.name }),
    detail,
    details: lines.join('\n'),
    detailsMessage: t('dialogs.authored.detailsMessage', { name: displayName }),
    // 取消排第一：defaultId 与 cancelId 都落在它上面（回车 / Esc 都是取消），「安装」是明确的最后一个主按钮
    buttons: [t('dialogs.authored.btnCancel'), t('dialogs.authored.btnDetails'), t('dialogs.authored.btnInstall')],
    detailsButtons: [t('dialogs.authored.btnBack'), t('dialogs.authored.btnCancel')]
  }
}
