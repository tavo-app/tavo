import fs from 'fs'
import path from 'path'
import type { ChatModelOption } from '../../shared/agentChat.ts'

/** 它落盘的形状里我们用得上的那几个字段（其余一概不碰） */
interface RawModel {
  id?: unknown
  name?: unknown
  section?: unknown
  thinking?: { effort_options?: unknown }
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

/** 它自己写的 effort 档位（`{id,name}`）→ 我们的 `{id,label}`；没有就不带 */
function effortsOf(raw: RawModel): ChatModelOption['effortLevels'] {
  const list = raw.thinking?.effort_options
  if (!Array.isArray(list)) return undefined
  const out = list
    .map((e) => (e && typeof e === 'object' ? { id: str((e as { id?: unknown }).id), label: str((e as { name?: unknown }).name) } : null))
    .filter((e): e is { id: string; label: string } => !!e?.id && !!e.label)
  return out.length ? out : undefined
}

/**
 * 缓存文件内容 → 下拉用的选项。认不出来返回 null（**不抛**）。
 *
 * **选项的 id 用别名（`opus`）而不是完整 id（`claude-opus-5-5`）**：发给 `--model` 的值要稳定，
 * 官方说明里别名就是「指向该系列最新的那个」；完整 id 写死进偏好，模型一换代用户就停在旧版本上。
 * 完整名只进 `label`，让人看得见自己在用哪个版本。
 */
export function parseClaudeCatalog(text: string): ChatModelOption[] | null {
  let j: unknown
  try {
    j = JSON.parse(text)
  } catch {
    return null
  }
  if (!j || typeof j !== 'object') return null
  const root = j as { version?: unknown; catalog?: { surface?: unknown; config?: { models?: unknown; provider_alias_targets?: unknown } } }
  // 只认已经核对过的那一版形状
  if (root.version !== 2 || root.catalog?.surface !== 'cc') return null
  const models = root.catalog.config?.models
  const aliases = root.catalog.config?.provider_alias_targets
  if (!Array.isArray(models) || !aliases || typeof aliases !== 'object') return null

  // 完整 id → 别名。别名表是「别名 → {default, per_provider}」，这里只认 default：
  // per_provider 是 bedrock / vertex 这些后端各自的指向，我们起的是本机 CLI，走的就是 default。
  const aliasOf = new Map<string, string>()
  for (const [alias, target] of Object.entries(aliases as Record<string, unknown>)) {
    const id = str((target as { default?: unknown } | null)?.default)
    if (id && !aliasOf.has(id)) aliasOf.set(id, alias)
  }

  const out: ChatModelOption[] = []
  for (const raw of models as RawModel[]) {
    if (!raw || typeof raw !== 'object' || raw.section !== 'main') continue
    const id = str(raw.id)
    const label = str(raw.name)
    if (!id || !label) continue
    const alias = aliasOf.get(id)
    // 别名对不上就跳过：宁可少一项，也不要发一个 CLI 可能不认的名字
    if (!alias) continue
    const efforts = effortsOf(raw)
    out.push({ id: alias, label, ...(efforts ? { effortLevels: efforts } : {}) })
  }
  return out.length ? out : null
}

/** 目录里挑一个：最近取回的那个（多账号 / 多 surface 时文件不止一个） */
export function pickCatalogFile(files: { name: string; mtimeMs: number }[]): string | null {
  const best = [...files].sort((a, b) => b.mtimeMs - a.mtimeMs)[0]
  return best ? best.name : null
}

/** Claude 的配置目录：跟着 `CLAUDE_CONFIG_DIR` 走（多账号时每个账号一个目录），没设才用 `~/.claude` */
function configDir(accountEnv?: Record<string, string>): string {
  return accountEnv?.CLAUDE_CONFIG_DIR || process.env.CLAUDE_CONFIG_DIR || path.join(process.env.HOME || '', '.claude')
}

/** 读本机缓存，取不到就 undefined（让上层按「这次没探到」处理，用上次成功的或兜底） */
export function readClaudeModels(accountEnv?: Record<string, string>): ChatModelOption[] | undefined {
  try {
    const dir = path.join(configDir(accountEnv), 'cache', 'model-catalog')
    const files = fs.readdirSync(dir)
      .filter((n) => n.endsWith('.json'))
      .map((name) => {
        try {
          return { name, mtimeMs: fs.statSync(path.join(dir, name)).mtimeMs }
        } catch {
          return null
        }
      })
      .filter((f): f is { name: string; mtimeMs: number } => !!f)
    const pick = pickCatalogFile(files)
    if (!pick) return undefined
    return parseClaudeCatalog(fs.readFileSync(path.join(dir, pick), 'utf8')) ?? undefined
  } catch {
    return undefined
  }
}
