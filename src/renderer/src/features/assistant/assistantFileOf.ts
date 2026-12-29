// 助理产出的文件（v2 D17A）：assistant_save_file 成功后在回复里画一张文件卡，点开盖住整个窗口的预览弹窗。
// 这里只做纯判断与格式化（零依赖、可单测）：认出这一行工具调用是不是一次成功的保存、卡上要的字段；字节数；CSV 解析。
// 只认宿主自己那个 server（同 memoryMarkOf）；没成功的不画卡，照旧在工具摘要里，失败要看得见。
// 返回字段对齐主进程 main/assistant/files.ts 的 callFileTool（name / path / kind / bytes / summary），改字段两边一起改。

export const ASSISTANT_FILE_KINDS = ['md', 'html', 'txt', 'csv', 'json'] as const
export type AssistantFileKind = (typeof ASSISTANT_FILE_KINDS)[number]
export interface AssistantFile { name: string; path: string; kind: AssistantFileKind; bytes: number; summary?: string }

interface ExecLike { tool?: { server?: string; name: string }; state: string; output?: string; detail?: string }

function parse(text: string | undefined): Record<string, unknown> | null {
  if (!text) return null
  try {
    const v: unknown = JSON.parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const isOwnSave = (tool: ExecLike['tool']): boolean => {
  if (!tool) return false
  if (tool.name === 'mcp__eas-term__assistant_save_file') return tool.server === undefined || tool.server === 'eas-term'
  return tool.server === 'eas-term' && tool.name === 'assistant_save_file'
}

// omp（TAVO harness）的 ACP 更新里没有工具名（只有模型给的一句 label），exec 上 tool 是空的：
// 这时只认「结果长得就是 assistant_save_file 的回执」——落在 assistant/files/ 下、带宿主固定的那句 message。
// 即便被伪造，卡片点开 / 读取 / 打开走主进程 resolveAssistantFile，只放行 files/ 里的真实文件，伪造不出越界读取。
const OMP_SAVE_PATH = /[\\/]assistant[\\/]files[\\/]/
const OMP_SAVE_MESSAGE = '对话里会出现一张文件卡' // i18n-allow: 宿主回给 AI 的回执里的固定句，用来认 omp 的保存结果

export function assistantFileOf(e: ExecLike): AssistantFile | null {
  if (e.state !== 'ok') return null
  const noTool = !e.tool
  if (!noTool && !isOwnSave(e.tool)) return null
  const r = parse(e.output)
  if (!r || r.ok !== true) return null
  if (noTool && !(typeof r.path === 'string' && OMP_SAVE_PATH.test(r.path) && typeof r.message === 'string' && r.message.includes(OMP_SAVE_MESSAGE))) return null
  const kind = ASSISTANT_FILE_KINDS.find((k) => k === r.kind)
  const { name, path, bytes } = r
  // 绝对路径：macOS / Linux 以 / 开头，Windows 是盘符开头
  if (!kind || typeof name !== 'string' || !name || typeof path !== 'string' || !/^(\/|[A-Za-z]:[\\/])/.test(path) || typeof bytes !== 'number') return null
  const input = parse(e.detail)
  const summary = typeof r.summary === 'string' && r.summary ? r.summary : typeof input?.summary === 'string' && input.summary ? input.summary : undefined
  return { name, path, kind, bytes, ...(summary ? { summary } : {}) }
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

/** 解析 CSV：引号里的逗号 / 换行、两个引号转义成一个、CRLF；最多 maxRows 行（预览不需要更多） */
export function parseCsv(text: string, maxRows = 500): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  const endRow = (): void => { row.push(cell); rows.push(row); row = []; cell = '' }
  for (let i = 0; i < text.length && rows.length < maxRows; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; endRow() }
    else cell += ch
  }
  if ((cell !== '' || row.length > 0) && rows.length < maxRows) endRow()
  return rows
}
