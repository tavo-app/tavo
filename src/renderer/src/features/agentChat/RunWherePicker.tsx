import { useRef, useState, type CSSProperties } from 'react'
import type { CloudMachineView } from '../../../../shared/cloudMachines'
import { useT } from '../../i18n.ts'
import { useStore } from '../../store'
import { ChevronDownIcon, MonitorIcon, ServerIcon } from '../../ui/Icons'
import { useRequest, useSubscription } from '../../ui/effects.ts'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import { cliChipText } from '../workspace/cloudMachinesModel.ts'
import { CloudExecutionWizard } from './CloudExecutionWizard'
import { ComposerPopover } from './ComposerPopover'
import { runWhereModel, type RunWhereItem } from './runWhereModel.ts'
import { setupEntry } from './machineSetupModel.ts'
import { useMachineSetup } from './useMachineSetup.ts'

/** 弹层宽度（px）：菜单档默认 200 放不下「名字 + 一行原因」，原因再长靠省略号、悬停看全文 */
const WHERE_MENU_WIDTH = 280

const openMachineSettings = (): void => { window.dispatchEvent(new CustomEvent('eas:open-settings', { detail: { tab: 'cloud' } })) }

/** 输入框「在哪跑」：芯片 + 弹层（结构照 ConversationModelPicker / ComposerActions：芯片触发、ComposerPopover 菜单档，
 *  键盘上下、Esc 还焦点、点外关闭、弹层动效契约都由 ComposerPopover 给）。新对话（没有 sessionId）选的值交给父组件
 *  （onChange，首条带 cloudMachine）；已经起来的对话走主进程 agentChat:cloudPreference，忙时只改下一轮。
 *  画成什么样、哪几行能点，判定都在 runWhereModel.ts（纯函数，有单测）。 */
export function RunWherePicker({ supported, cli, sessionId, selected = null, onChange, disabled = false, busy = false }: {
  /** 这个 adapter / 角色 / 归属此刻能不能走机器（能力判据在调用方：ChatToolbar 看 capabilities，新对话看 startupCloud.ts） */
  supported: boolean; cli: string; sessionId?: string
  /** 新对话里父组件拿着的选择；null = 本机 */
  selected?: string | null
  onChange?: (machine: string | null) => void; disabled?: boolean; busy?: boolean
}): JSX.Element | null {
  const t = useT()
  const mcpEnabled = useStore(s => s.mcpEnabled)
  const [open, setOpen] = useState(false)
  const [wizardOpen, setWizardOpen] = useState(false)
  // 正在装的那台（全应用一份）。在这个对话里开的头，芯片才跟着说「安装中」，别的对话只在菜单底部有一行
  const setup = useMachineSetup()
  const [addedHere, setAddedHere] = useState(false)
  const entry = setupEntry(setup.view)
  const [changing, setChanging] = useState(false)
  const [note, setNote] = useState('')
  const anchor = useRef<HTMLButtonElement>(null)

  const list = useRequest('machines', async () => { const all = await window.api.cloudMachines.list(); return Array.isArray(all) ? all : [] })
  const tools = useRequest('gateway', () => window.api.capabilities.cloudGatewayEnabled())
  const machines: CloudMachineView[] = list.error ? [] : list.data ?? []
  const gateway = tools.data === true && !tools.error && !!list.data && !list.error
  // 已经起来的对话：选择与「能不能走机器」都以主进程为准
  const prefKey = sessionId ? `${cli}|${sessionId}` : null
  const pref = useRequest(prefKey, async () => {
    const r = await window.api.cloudExecution.preference(sessionId!)
    if (!r.ok) throw new Error(r.error)
    return { supported: r.supported === true, machine: typeof r.machine === 'string' ? r.machine : null }
  })
  const sessionEligible = !sessionId || (!pref.error && pref.data?.supported === true)
  useSubscription((emit) => window.api.cloudMachines.onChange(emit), () => list.reload())
  useSubscription((emit) => window.api.capabilities.onChange(emit), () => { tools.reload({ clear: true }); list.reload(); pref.reload() })
  /** 在这里改过的，盖过读回来的 */
  const [picked, setPicked] = useState<{ key: string; machine: string | null } | null>(null)
  const saved = pref.data?.machine ?? null
  const value = !sessionId ? selected : picked?.key === prefKey ? picked.machine : saved

  // 这一轮**起跑那一刻**选的哪台（呼吸看它，不看「现在选的」：中途改的，这一轮仍在原处跑，下一轮才换）。
  // 两个时刻要记：busy 翻的那一下；以及选择读回来的那一下 —— 发出第一条消息时这个控件是新挂上的，
  // 选择要从主进程读，比 busy 晚到，只在 busy 那一下取会取到 null，「选了机器的第一轮」就永远不呼吸。
  const loaded = !sessionId || pref.data !== undefined
  const [turn, setTurn] = useState({ busy, loaded, machine: busy ? value : null })
  if (turn.busy !== busy || turn.loaded !== loaded) {
    setTurn({ busy, loaded, machine: !busy ? null : turn.busy !== busy ? value : saved })
    if (turn.busy && !busy) setNote('')
  }
  const turnMachine = turn.machine
  if (disabled && open) setOpen(false)

  // 工作台工具（网关 / MCP）关着不藏芯片：机器行灰着说「工具关了」。主进程的 supported 也把通道算在里面，
  // 所以通道关着时它的「不支持」分不清是哪一种，只在通道开着时才拿它当 agent / 角色不支持
  const channel = gateway && mcpEnabled
  const installing = addedHere && value === null && entry === 'installing'
  const eligible = supported && (!channel || sessionEligible)
  const model = runWhereModel({ machines, selected: value, busy, turnMachine, eligible, channel })
  if (model.state === 'hidden') return null
  const chipName = model.chipLabel === null ? t('cloud.where.local') : model.missing ? t('cloud.where.missing') : model.chipLabel
  const tip = note || (installing ? t('cloud.setup.where.installing') : model.state === 'blocked' ? t(model.blockedKey === 'cloud.where.reason.gateway' ? 'cloud.where.tip.gateway' : 'cloud.tip.blocked')
    : model.state === 'local' ? t('cloud.where.tip.local')
    : model.state === 'running' ? t('cloud.where.tip.running', { name: chipName })
    : model.dot === 'offline' ? t('cloud.where.tip.offline', { name: chipName })
    : model.aiOnly ? t('cloud.where.tip.aiOnly', { name: chipName })
    : t('cloud.where.tip.machine', { name: chipName }))

  const choose = async (id: string | null): Promise<void> => {
    anchor.current?.focus({ preventScroll: true }); setOpen(false)
    if (id !== null && setup.view.stage === 'done' && id === setup.view.machineId) setup.act({ type: 'reset' }) // 选上了，那一行提示就收掉
    if (disabled || changing || id === value) return
    setChanging(true); setNote('')
    try {
      if (sessionId) {
        const r = await window.api.cloudExecution.preference(sessionId, id)
        if (!r.ok) { setNote(r.error || t('cloud.error.configuration')); return }
        setPicked({ key: `${cli}|${sessionId}`, machine: typeof r.machine === 'string' ? r.machine : null })
      } else onChange?.(id)
      if (busy) setNote(t('cloud.nextTurn'))
    } catch { setNote(t('cloud.error.configuration')) }
    finally { setChanging(false) }
  }
  const openWizard = (): void => { setOpen(false); setAddedHere(true); setWizardOpen(true) }
  // 机器名太长被省略时，悬停给全名（指针先于提示层的 mouseover 到达，这里补上 data-tip 正好赶上）
  const showFullName = (e: { currentTarget: HTMLElement }): void => {
    const el = e.currentTarget
    if (el.scrollWidth > el.clientWidth) el.dataset.tip = el.textContent ?? ''; else delete el.dataset.tip
  }
  const rowName = (it: RunWhereItem): string => it.id === null ? t('cloud.where.local') : it.label ?? it.id
  const rowSub = (it: RunWhereItem): string => it.id === null ? t('cloud.where.localHint') : it.reasonKey ? t(it.reasonKey) : it.aiOnly ? t('cloud.where.aiOnly') : t(`cloud.machines.status.${it.dot === 'online' || it.dot === 'offline' ? it.dot : 'unchecked'}` as const)

  return <span className="ac-where-control">
    <button ref={anchor} type="button" className={`ui-chip ac-where-chip is-${model.state}`} data-run-where={value ?? 'local'}
      aria-label={`${t('cloud.where.aria')}: ${chipName}`} aria-haspopup="menu" aria-expanded={open} aria-busy={changing || undefined}
      data-tip={tip} disabled={disabled} onClick={() => setOpen(v => !v)}>
      {model.chipLabel === null ? <MonitorIcon size={14} /> : <ServerIcon size={14} />}
      <span className="ac-where-label">{installing ? t('cloud.setup.where.chip') : chipName}</span>
      {installing ? <i className="ac-where-dot is-installing" aria-hidden="true" /> : model.dot && <i className={`ac-where-dot is-${model.dot}`} aria-hidden="true" />}
      <ChevronDownIcon size={10} />
    </button>
    <ComposerPopover open={open} anchor={anchor} onClose={() => setOpen(false)} title={t('cloud.where.title')} variant="menu" minWidth={WHERE_MENU_WIDTH}>
      <div className="ac-where-menu">
        <div className="ac-where-title">{t('cloud.where.title')}</div>
        {model.items.map((it, n) => <button key={it.id ?? ''} type="button" role="menuitemradio" aria-checked={it.selected} aria-disabled={it.disabled || undefined}
          className={`ac-where-item${it.selected ? ' is-selected' : ''}`} data-where-item={it.id ?? 'local'} data-pop-item="" style={{ '--i': n } as CSSProperties}
          data-tip={it.reasonKey ? t(it.reasonKey) : undefined} onClick={() => { if (!it.disabled) void choose(it.id) }}>
          <span className="ac-where-ic">{it.id === null ? <MonitorIcon size={14} /> : <ServerIcon size={14} />}</span>
          <span className="ac-where-main"><span className="ac-where-name" onPointerOver={showFullName}>{rowName(it)}</span><span className="ac-where-sub">{rowSub(it)}</span></span>
          {it.clis && <span className="ac-where-clis">{it.clis.map(c => <span key={c.id} className={`ac-where-cli is-${c.state}`} role="img" data-where-cli={c.id} data-cli-state={c.state}
            aria-label={cliChipText(c, t)} data-tip={cliChipText(c, t)}><CliBrandIcon cliId={c.id} size={12} /></span>)}</span>}
          {it.dot && <i className={`ac-where-dot is-${it.dot}`} aria-hidden="true" />}
        </button>)}
        <div className="ac-where-sep" role="separator" />
        {entry !== 'none' && <button type="button" role="menuitem" className="ui-btn ui-btn--ghost ui-btn--sm ac-where-foot" data-where-setup={entry} onClick={openWizard}>{t(`cloud.setup.where.${entry}`)}</button>}
        {model.showAdd
          ? entry === 'none' && <button type="button" role="menuitem" className="ui-btn ui-btn--ghost ui-btn--sm ac-where-foot" data-where-add="" onClick={openWizard}>{t('cloud.where.add')}</button>
          : <button type="button" role="menuitem" className="ui-btn ui-btn--ghost ui-btn--sm ac-where-foot" data-where-manage="" onClick={() => { setOpen(false); openMachineSettings() }}>{t('cloud.where.manage')}</button>}
      </div>
    </ComposerPopover>
    {/* 装完那一屏上由用户点「这个对话就用它」才选上，和在菜单里点那一行走同一个 choose；不替他选。 */}
    <CloudExecutionWizard open={wizardOpen} anchor={anchor} onClose={() => setWizardOpen(false)} cli={cli}
      onAdded={() => list.reload()} onUse={id => { void choose(id) }} />
    {note && <span className="ac-cloud-sr" role="status">{note}</span>}
  </span>
}
