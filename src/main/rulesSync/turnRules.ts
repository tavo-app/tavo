// 一段对话的规范互通跟踪器：一轮开始时给规范文件拍一张照，途中记下工具提到过哪几份，一轮结束时交给 engine 结算。
//
// **只认「这一轮工具提到过、内容也真变了」的那份**：git 拉取、切分支、别的会话同时改的都不算这段对话改的，搬过去会把别人的提交弄脏。
// 查哪几个文件夹：会话目录往上到仓库根，加仓库里别的带规范文件的子文件夹（问一次 git，之后每轮复用）；途中工具提到的新文件夹现加。
import fs from 'node:fs'
import path from 'node:path'

import type { ExecKind } from '../../shared/agentChat.ts'
import type { RulesLevel, RulesSyncNote } from '../../shared/rulesSync.ts'
import { gitExecCode } from '../git/gitExec.ts'
import { readSide, type RulesEngine, type RulesPair, type Side, type Snapshot } from './engine.ts'

const MAX_DIRS = 40
const MAX_TEXT = 200_000
const TOKEN = /[^\s"'`=(){}<>|;,，。：]*(?:CLAUDE|AGENTS)\.md/g
const SIDES: readonly Side[] = ['claude', 'agents']
const slash = (s: string): string => s.replace(/\\+/g, '/')

/** 命令里 `git …` 的那几段不算「动手改」：`git checkout CLAUDE.md`、`git add CLAUDE.md` 都会提到文件名 */
export function withoutGit(command: string): string {
  const body = command.replace(/^\s*\S*\b(?:ba|z)?sh\s+-l?c\s+["']?/, '')
  return body.split(/&&|\|\||[;\n]/).filter((seg) => !/^\s*(?:sudo\s+)?git\s/.test(seg)).join('\n')
}

export interface TurnRulesDeps {
  engine: Pick<RulesEngine, 'settle'>
  enabled(level: RulesLevel): boolean
  globalPair(): RulesPair
  /** 会话目录往上到哪一级为止；不在仓库里 = null，只看会话目录 */
  gitRoot(dir: string): string | null
  /** 这个文件夹不算项目（家目录、CLI 自己的配置目录） */
  notProject(dir: string): boolean
  /** 仓库里已有规范文件的位置（相对会话目录）；测试可换 */
  listRuleFiles?(cwd: string): Promise<string[]>
}

async function listByGit(cwd: string): Promise<string[]> {
  const r = await gitExecCode(cwd, ['ls-files', '-co', '--exclude-standard', '-z', '--', ':(glob)**/CLAUDE.md', ':(glob)**/AGENTS.md'], { timeoutMs: 5000 })
  return r.code === 0 ? r.stdout.split('\0').filter(Boolean) : []
}

/** 这份文件是不是那一刻之后才有的（同一毫秒的算之前） */
function bornAfter(file: string, at: number): boolean {
  try { return Math.floor(fs.statSync(file).birthtimeMs) > at } catch { return false }
}

/** 认「这个文件夹 + 分隔符」：绝对路径里的空格会把 TOKEN 截断，先把前缀换掉再切。命令里写成 `\\ `、Windows 的双反斜杠也认 */
function prefixOf(dir: string): RegExp {
  const parts = dir.split(/[\\/]+/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\\\* '))
  return new RegExp(`${parts.join('[\\\\/]+')}[\\\\/]+`, 'g')
}

export interface SessionRules {
  turnStart(): void
  tool(kind: ExecKind | undefined, detail: string | undefined, id?: string): void
  /** 结算；没有要说的回空。`anchor` = 这一轮最后一个工具（界面按它找到该挂的那一轮） */
  turnEnd(): { anchor: string; notes: RulesSyncNote[] } | null
}

export function createTurnRules(cwd: string, deps: TurnRulesDeps): SessionRules {
  const root = path.resolve(cwd)
  const base = deps.gitRoot(root)
  const inside: [RegExp, string][] = [[prefixOf(root), ''], ...(base && base !== root ? [[prefixOf(base), `${slash(path.relative(root, base))}/`] as [RegExp, string]] : [])]
  let extra: string[] = []
  void (deps.listRuleFiles ?? listByGit)(root).then((files) => { extra = [...new Set([...extra, ...files.map((f) => path.dirname(path.resolve(root, f)))])].slice(0, MAX_DIRS); if (on && deps.enabled('project')) for (const d of extra) addDir(d, true) }).catch(() => {})

  let pairs = new Map<string, { pair: RulesPair; start: Snapshot }>()
  let text = ''
  let anchor = ''
  let on = false
  let startedAt = 0

  const snap = (pair: RulesPair, late = false): Snapshot => {
    const read = (s: Side): string | null => { const f = readSide(pair[s], pair.level); return f.state !== 'ok' || (late && bornAfter(pair[s], startedAt)) ? null : f.text }
    return { claude: read('claude'), agents: read('agents') }
  }
  /** `late` = 途中才拍：工具的事件可能比它写文件晚到，这一轮才有的文件按「开始时没有」算，不然读到的已经是改完的 */
  const addDir = (dir: string, late = false): void => {
    if (pairs.has(dir) || pairs.size > MAX_DIRS || deps.notProject(dir)) return
    const folder = slash(path.relative(base ?? root, dir))
    const pair: RulesPair = { level: 'project', claude: path.join(dir, 'CLAUDE.md'), agents: path.join(dir, 'AGENTS.md'), ...(folder && !folder.startsWith('..') ? { folder } : {}) }
    pairs.set(dir, { pair, start: snap(pair, late) })
  }
  const real = (p: string): string => { try { return fs.realpathSync.native(p) } catch { return p } }

  return {
    turnStart() {
      pairs = new Map(); text = ''; anchor = ''; startedAt = Date.now()
      const project = deps.enabled('project'), global = deps.enabled('global')
      on = project || global
      if (global) { const pair = deps.globalPair(); pairs.set('global', { pair, start: snap(pair) }) }
      if (!project) return
      for (let dir = root; ; dir = path.dirname(dir)) {
        addDir(dir)
        if (!base || dir === base || path.dirname(dir) === dir) break
      }
      for (const dir of extra) addDir(dir)
    },
    tool(kind, detail, id) {
      if (!on || kind === 'read' || kind === 'search') return
      if (id) anchor = id
      if (!detail || text.length > MAX_TEXT) return
      const said = kind === 'terminal' ? withoutGit(detail) : detail
      if (!/(?:CLAUDE|AGENTS)\.md/.test(said)) return
      const tokens = [...new Set(said.slice(0, MAX_TEXT).match(TOKEN) ?? [])]
      text += '\n' + tokens.join('\n')
      if (!deps.enabled('project')) return
      const local = inside.reduce((s, [at, to]) => s.replace(at, () => to), said.slice(0, MAX_TEXT))
      for (const t of new Set(local.match(TOKEN) ?? [])) {
        // 文件夹这会儿可能还没有：工具开始时才报，新建文件会连文件夹一起建
        const dir = path.dirname(path.resolve(root, t))
        const rel = path.relative(base ?? root, dir)
        if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) continue
        addDir(dir, true)
        // 下一轮开始时就给它拍，不再等工具提到
        if (extra.length < MAX_DIRS && !extra.includes(dir)) extra.push(dir)
      }
    },
    turnEnd() {
      if (!on || !text) return null
      const tokens = text.split('\n').filter(Boolean)
      const said = (file: string): boolean => {
        const p = slash(file), r = slash(real(file))
        return tokens.some((t) => { const s = slash(t).replace(/^(?:\.\/|~\/?|\$HOME\/?)/, ''); return p.endsWith(s) || r.endsWith(s) || (path.isAbsolute(t) && slash(real(t)) === r) })
      }
      const notes: RulesSyncNote[] = []
      for (const { pair, start } of pairs.values()) {
        if (!deps.enabled(pair.level)) continue
        const mentioned = new Set(SIDES.filter((s) => said(pair[s])))
        if (mentioned.size) notes.push(...deps.engine.settle(pair, start, mentioned))
      }
      text = ''
      return notes.length ? { anchor, notes } : null
    }
  }
}
