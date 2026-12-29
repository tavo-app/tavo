// 设置 ·「机器」页的纯模型（2026-12-16，机器库第一期任务 7）：机器行的状态胶囊 / 原因 / 上次检查，和 includeFiles 的解析。
// 第二期（Task 6）加：行上的远程 CLI 小芯片（已登录 / 没登录 / 没装）、runner 旧的提示、远程 AI 时长输入的夹值、展开区摘要。
// 和渲染分开才能单测；词典由调用方给（useT 的 t），这里除 latestMachine 外不碰窗口。
import { exportableFile, type CloudErrorCode } from '../../../../shared/cloudExecution.ts'
import type { CloudMachine, CloudMachineInput, CloudMachineRemoveOptions, CloudMachineRemoveResult, CloudMachineResult, CloudMachineView } from '../../../../shared/cloudMachines.ts'
import type { RemoteCli } from '../../../../shared/cloudTasks.ts'
import type { I18nKey, T } from '../../../../shared/i18n/index.ts'

export type MachineTone = 'ok' | 'danger' | 'warn' | 'neutral'
/** 远程 CLI 的三态：装了且有凭证文件 / 装了没登录 / 没装（探测只看凭证文件在不在，不读内容） */
export type CliChipState = 'ready' | 'signedOut' | 'missing'
export interface CliChip { id: RemoteCli; state: CliChipState }
export interface MachineRowModel {
  tone: MachineTone
  labelKey: I18nKey
  /** 连不上 / 档案读不了时的一句人话原因 */
  reasonKey?: I18nKey
  /** 「2 分钟前检查」；没有档案时为空 */
  lastCheckedText: string
  /** 上次检查报来的远程 CLI（runner 报了远程 AI 能力才有；停用 / 读不了时为空） */
  clis: CliChip[]
  /** 在线、但上次检查没报远程 AI 能力：runner 旧（或探测早于第二期）——行上给一句并带「重新生成安装脚本」入口 */
  aiHintKey?: 'cloud.machines.ai.outdated' | 'cloud.machines.ai.outdatedDirect'
}

export const CLI_LABEL: Record<RemoteCli, string> = { claude: 'Claude Code', codex: 'Codex' }
export function cliChipText(c: CliChip, t: T): string { return t(`cloud.machines.cli.${c.state}`, { cli: CLI_LABEL[c.id] }) }
export const cliChipTone = (c: CliChip): MachineTone => c.state === 'ready' ? 'ok' : c.state === 'signedOut' ? 'warn' : 'neutral'

/** 上次检查报来的远程 CLI 三态；runner 没报远程 AI 能力（tasks 不是 1 或没有 clis）→ null。设置行与「在哪跑」弹层行尾共用。 */
export function machineClis(m: Pick<CloudMachine, 'probe'>): CliChip[] | null {
  const p = m.probe
  if (p?.tasks !== 1 || !p.clis) return null
  return p.clis.map(c => ({ id: c.id, state: !c.installed ? 'missing' : c.signedIn ? 'ready' : 'signedOut' }))
}

function aiFields(m: CloudMachine, online: boolean): Pick<MachineRowModel, 'clis' | 'aiHintKey'> {
  const clis = machineClis(m)
  if (clis) return { clis }
  // 只在这台开了远程 AI 子任务时提示 runner 太旧：第一期只用隔离命令的机器不需要远程 AI，提示是噪音（final-fix 8）
  return { clis: [], ...(online && m.consent.aiSubtasks ? { aiHintKey: m.transport.direct ? 'cloud.machines.ai.outdatedDirect' as const : 'cloud.machines.ai.outdated' as const } : {}) }
}

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR

function checkedText(at: number | undefined, now: number, t: T): string {
  if (at === undefined) return t('cloud.machines.checked.never')
  const ago = Math.max(0, now - at)
  if (ago < MIN) return t('cloud.machines.checked.now')
  if (ago < HOUR) return t('cloud.machines.checked.min', { n: Math.floor(ago / MIN) })
  if (ago < DAY) return t('cloud.machines.checked.hour', { n: Math.floor(ago / HOUR) })
  return t('cloud.machines.checked.day', { n: Math.floor(ago / DAY) })
}

/** 状态以主进程给的 view.status 为准（停用压过旧的检查结果）；连不上时按固定错误码给原因。 */
export function machineRowModel(view: CloudMachineView, now: number, t: T): MachineRowModel {
  const m = view.machine
  if (!m || view.status === 'unreadable') return { tone: 'warn', labelKey: 'cloud.machines.status.unreadable', reasonKey: 'cloud.machines.reason.unreadable', lastCheckedText: '', clis: [] }
  const lastCheckedText = checkedText(m.probe?.at, now, t)
  if (view.status === 'disabled') return { tone: 'neutral', labelKey: 'cloud.machines.status.disabled', lastCheckedText, clis: [] }
  if (view.status === 'online') return { tone: 'ok', labelKey: 'cloud.machines.status.online', lastCheckedText, ...aiFields(m, true) }
  if (view.status === 'offline') {
    const e = m.probe?.error
    // 填 IP 添加的机器没有别名、也不用自己跑脚本：说的话不一样
    const direct = !!m.transport.direct
    const reasonKey: I18nKey = e === 'transport' ? (direct ? 'cloud.machines.reason.direct.transport' : 'cloud.machines.reason.transport')
      : e === 'unsupported' ? (direct ? 'cloud.machines.reason.direct.reinstall' : 'cloud.machines.reason.unsupported')
        : e === 'configuration' || e === 'policy' ? (direct ? 'cloud.machines.reason.direct.reinstall' : 'cloud.machines.reason.configuration')
          : 'cloud.machines.reason.unknown'
    return { tone: 'danger', labelKey: 'cloud.machines.status.offline', reasonKey, lastCheckedText, ...aiFields(m, false) }
  }
  return { tone: 'neutral', labelKey: 'cloud.machines.status.unchecked', lastCheckedText, ...aiFields(m, false) }
}

/** 远程 AI 子任务时长输入：只认数字，四舍五入后夹在 5–240；空 / 不是数字 → null（界面退回原值、不存）。 */
export function clampTaskMinutes(text: string): number | null {
  const v = text.trim()
  if (!/^\d+(\.\d+)?$/.test(v)) return null
  return Math.min(240, Math.max(5, Math.round(Number(v))))
}

/** 「机器详情」收起时的一行摘要：项目数 · 额外文件数 · 远程 AI 开 / 关 */
export function detailsSummary(m: CloudMachine, t: T): string {
  return [t('cloud.machines.details.summary', { projects: Object.keys(m.projects).length, files: m.includeFiles.length }),
    t(m.consent.aiSubtasks ? 'cloud.machines.details.aiOn' : 'cloud.machines.details.aiOff')].join(' · ')
}

/** 机器操作失败的人话：固定错误码走 cloud.error.*；「还有任务没结束」用机器页自己的说法。 */
export function machineErrorText(code: CloudErrorCode, t: T): string {
  return code === 'pending' ? t('cloud.machines.error.pending') : t(`cloud.error.${code}`)
}

/** 改项目路径失败的人话（setProject）：路径不合格 / 被占用 / 那台机器上用不了各说各的。 */
export function pathErrorText(code: CloudErrorCode, t: T): string {
  if (code === 'configuration') return t('cloud.machines.path.invalid')
  if (code === 'policy') return t('cloud.machines.path.policy')
  if (code === 'not-ready' || code === 'unsupported') return t('cloud.machines.path.notReady')
  return machineErrorText(code, t)
}

export type MachineInputPatch = Partial<Pick<CloudMachineInput, 'name' | 'transport' | 'runnerPath' | 'workRoot' | 'includeFiles' | 'aiPermission' | 'aiTaskMinutes'>> &
  { consent?: Partial<CloudMachine['consent']> }

/** 保存时把「这次改的几样」叠到**保存那一刻读到的**机器上（不是打开向导 / 渲染时的旧快照）：
 *  includeFiles 决定哪些文件离开本机，旧快照一覆盖就把用户刚删的文件悄悄加回去。current 为空 = 新机器。 */
export function mergeMachineInput(current: CloudMachine | null, patch: MachineInputPatch): CloudMachineInput {
  return {
    name: patch.name ?? current?.name ?? '',
    transport: patch.transport ?? current?.transport ?? { kind: 'ssh', alias: '' },
    runnerPath: patch.runnerPath ?? current?.runnerPath ?? '',
    workRoot: patch.workRoot ?? current?.workRoot ?? '',
    includeFiles: patch.includeFiles ?? current?.includeFiles ?? [],
    aiPermission: patch.aiPermission ?? current?.aiPermission ?? 'worktree',
    aiTaskMinutes: patch.aiTaskMinutes ?? current?.aiTaskMinutes ?? 60,
    consent: {
      isolatedCommands: patch.consent?.isolatedCommands ?? current?.consent.isolatedCommands ?? false,
      aiSubtasks: patch.consent?.aiSubtasks ?? current?.consent.aiSubtasks ?? false,
    },
  }
}

/** 保存前现读一次这台机器（主进程没有按 id 取的 IPC，从列表里找）；读不到返回 null，由调用方决定退路。 */
export async function latestMachine(id: string): Promise<CloudMachine | null> {
  try { return (await window.api.cloudMachines.list()).find(v => v.id === id)?.machine ?? null } catch { return null }
}

/** 机器详情里改一样东西（额外文件 / 跑命令的同意）：叠到**保存那一刻现读的**机器上再存。现读失败或机器已不在 → 拒绝、不存
 *  （拿渲染时的旧快照兜底，会把刚由 setAi 改的远程 AI 同意 / 权限 / 时长悄悄改回去）。api 由调用方给（界面传 window.api.cloudMachines）。 */
export async function saveMachinePatch(id: string, patch: MachineInputPatch, api: {
  list(): Promise<CloudMachineView[]>; save(input: CloudMachineInput, id?: string): Promise<CloudMachineResult>
}): Promise<CloudMachineResult> {
  let current: CloudMachine | null = null
  try { current = (await api.list()).find(v => v.id === id)?.machine ?? null } catch { current = null }
  if (!current) return { ok: false, error: 'unknown' }
  return api.save(mergeMachineInput(current, patch), id)
}

/** 「额外文件」输入框的草稿：base = 上次载入时的文本，revision = 载入时的机器版本；
 *  conflict = 草稿改过、而别处又改了文件清单（remote 是那边的新值）。 */
export interface FilesDraft { text: string; base: string; revision: number; conflict: boolean; remote?: string }

export function filesDraftFrom(m: Pick<CloudMachine, 'revision' | 'includeFiles'>): FilesDraft {
  const text = m.includeFiles.join('\n')
  return { text, base: text, revision: m.revision, conflict: false }
}

/** 机器版本变了：草稿没动过就跟着换；动过但文件清单没变（改的是别的字段）只记新版本；
 *  动过且文件清单也被别处改了 → 两边都不悄悄覆盖，标冲突让界面说一句。 */
export function syncFilesDraft(d: FilesDraft, m: Pick<CloudMachine, 'revision' | 'includeFiles'>): FilesDraft {
  if (m.revision === d.revision) return d
  const remote = m.includeFiles.join('\n')
  if (d.text === d.base) return filesDraftFrom(m)
  if (remote === d.base) return { ...d, revision: m.revision, conflict: false, remote: undefined }
  return { ...d, revision: m.revision, conflict: true, remote }
}

/** 「额外同步文件」输入：逗号或换行分隔；去空白、去重；不合格的（绝对路径、..、凭证类）单列给界面报。 */
export function parseIncludeFiles(text: string): { files: string[]; bad: string[] } {
  const files: string[] = [], bad: string[] = []
  for (const raw of text.split(/[,\n，]/)) {
    const f = raw.trim()
    if (!f) continue
    if (!exportableFile(f)) { if (!bad.includes(f)) bad.push(f); continue }
    if (!files.includes(f)) files.push(f)
  }
  return { files, bad }
}

export interface RemoveMachineDeps {
  t: T
  confirm: (c: { message: string; confirmLabel: string; danger?: boolean; onConfirm: () => void }) => void
  remove: (id: string, opts?: CloudMachineRemoveOptions) => Promise<CloudMachineRemoveResult>
  fail: (code: CloudErrorCode) => void
  /** 测试用：拿到每次删除请求的 promise */
  track?: (p: Promise<void>) => void
}
/** 删机器的确认流程：先问「删除？」；主进程说这台上还有远程 AI 子任务在跑（aiTasks）时再弹一张危险确认，
 *  写明本机放弃、远端可能跑到时长上限，点了才带 abandonAiTasks 再删；取消就什么都不做。隔离命令没结束照旧报 pending。 */
export function removeMachineFlow(target: { id: string; name: string }, d: RemoveMachineDeps): void {
  const run = (opts?: CloudMachineRemoveOptions): void => {
    const p = d.remove(target.id, opts).then(r => {
      if (r.ok) return
      if (!opts && r.error === 'pending' && r.aiTasks) {
        d.confirm({ message: d.t('cloud.machines.deleteAbandonConfirm', { name: target.name }), confirmLabel: d.t('cloud.machines.deleteAbandon'), danger: true, onConfirm: () => run({ abandonAiTasks: true }) })
        return
      }
      d.fail(r.error)
    }, () => d.fail('unknown'))
    d.track?.(p)
  }
  d.confirm({ message: d.t('cloud.machines.deleteConfirm', { name: target.name }), confirmLabel: d.t('cloud.machines.delete'), danger: true, onConfirm: () => run() })
}
