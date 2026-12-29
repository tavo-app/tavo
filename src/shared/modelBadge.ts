
export interface ClaudeModelId {
  /** `opus` / `sonnet` / `fable` / `haiku` / 以后的新系列 */
  family: string
  /** 给人看的版本：`5.5`、`5.2`、只有主版本时就是 `5` */
  version: string
}

/** `claude-<系列>-<主>[-<次>]` → 系列与版本。认不出来返回 null（**不猜**）。
 *  系列名不写死枚举：出了新系列也要能显示，而不是退回裸 id。 */
export function parseClaudeModelId(id: string | null | undefined): ClaudeModelId | null {
  if (!id) return null
  const m = /^claude-([a-z][a-z0-9]*)-(\d+)(?:-(\d+))?$/i.exec(id.trim())
  if (!m) return null
  const [, family, major, minor] = m
  return { family: family.toLowerCase(), version: minor ? `${major}.${minor}` : major }
}

/** 首字母大写，给没有别名可用时当系列名显示（`mythos` → `Mythos`） */
function titleCase(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s
}

export function modelBadgeLabel(input: {
  /** 用户在下拉里选中的那一项的显示名。没选过 = undefined */
  selectedLabel: string | undefined
  /** CLI 自己报的、当前**实际**在用的 id（`claude-opus-5-5`）。拿不到 = null */
  actualId: string | null | undefined
  /** 刚选了别的模型、下一条消息才生效 */
  pending: boolean
  /** 什么都没有时的兜底文案（词典里的「默认」） */
  fallback: string
}): string {
  const { selectedLabel, actualId, pending, fallback } = input
  // 刚切过还没生效：显示他选的那个。这时 actualId 还是上一个模型的，照它显示等于答非所问
  if (pending) return selectedLabel || fallback
  const parsed = parseClaudeModelId(actualId)
  // **认得出实际在跑什么，就只按实际显示**（`Opus 5.5`）。
  // 不拿「所选的 label」来拼：下拉的 label 来自 Claude Code 的清单缓存，而会话可能是用完整 id
  // 或旧的别名指向起的——两者不一致时，按钮必须说实际那个，否则就是在骗人。
  // 格式与下拉里的 `name` 一致（`Opus 5.5`），不另造一种写法。
  if (parsed) return `${titleCase(parsed.family)} ${parsed.version}`
  // 认不出（非 Claude 的 id、或者还没报过）：退回原来的显示
  return selectedLabel || actualId || fallback
}

export function knownModelLabel(i: {
  /** 能力声明 / 目录里的模型清单（`ToolbarModel.models`） */
  models: readonly { id: string; label?: string }[]
  /** 用户在下拉里选的那项 id（`paramsPick.model`）；跟随默认 = '' / undefined */
  selected?: string
  /** CLI 报的实际 id（`ChatView.model`） */
  actual?: string | null
}): string {
  const { models, selected, actual } = i
  return modelBadgeLabel({
    selectedLabel: models.find(m => m.id === (selected || actual))?.label || selected || undefined,
    actualId: actual,
    pending: !!selected && selected !== actual,
    fallback: ''
  })
}

export function rowModelText(label: string): string {
  const cut = label.lastIndexOf('/')
  return cut < 0 ? label : label.slice(cut + 1) || label
}
