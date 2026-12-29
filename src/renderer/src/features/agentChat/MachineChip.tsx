// 机器芯片（2026-12-16，机器库第一期任务 9）。两种：
//   · MachineChip   —— 用户气泡里正文的 `@机器名`：外形沿用气泡芯片（.ac-user-ref，配色靠 currentColor，气泡底是反色的，.ui-chip 的底放进去会看不见字），
//                      前面一个图标、后面一个状态点；点开 .ui-pop 弹层：状态、系统、别名、上次检查、「管理机器…」。
//                      正文里的 `@` 仍在 DOM 里（隐去），选中复制出来和发出去的原文一字不差。
//   · MachineOnChip —— 工具摘要胶囊前面那一枚「在 X 上」：静态 .ui-chip（胶囊本身是按钮，里面不能再套按钮）。
// 机器信息按 id 从共享缓存（useCloudMachineViews）取，随 cloudMachines:changed 刷新；机器已被删 / 本窗口没有 → 弹层说「已不在机器列表里」。
import { useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { semanticIconSvg } from '../../ui/SemanticIcons'
import { Popover } from '../../ui/Popover'
import { useT } from '../../i18n.ts'
import type { ComposerReference } from './composerReferences'
import { registerChipSource } from './chipClipboard.ts'
import { machinePopModel } from './machineRefModel.ts'
import { useCloudMachineViews } from './useCloudMachineViews.ts'
import { machineDot } from './runWhereModel.ts'
import type { CloudMachineView } from '../../../../shared/cloudMachines.ts'

const openMachineSettings = (): void => { window.dispatchEvent(new CustomEvent('eas:open-settings', { detail: { tab: 'cloud' } })) }


export function MachineChip({ reference: r }: { reference: ComposerReference }): JSX.Element {
  const tr = useT()
  const views = useCloudMachineViews()
  const id = r.id.replace(/^machine:/, '')
  const view = views.find(v => v.id === id) ?? null
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(0)
  const anchor = useRef<HTMLSpanElement>(null)
  const model = machinePopModel(r.label, view, now || Date.now(), tr)
  const toggle = (): void => { setNow(Date.now()); setOpen(v => !v) }
  const onClick = (e: MouseEvent): void => {
    // 正在拖选文字时松手落在芯片上，不算点
    if ((window.getSelection()?.toString().length ?? 0) > 0) return
    e.stopPropagation()
    toggle()
  }
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Enter' && e.key !== ' ') return // ime-allow: 焦点在芯片（非输入区）上的键盘激活
    e.preventDefault()
    toggle()
  }
  return <>
    <span ref={(el) => { (anchor as { current: HTMLSpanElement | null }).current = el; registerChipSource(el, r) }} className="ac-user-ref ac-machine-chip" data-kind="machine" data-ref-raw={r.raw}
      tabIndex={0} role="button" aria-haspopup="dialog" aria-expanded={open} aria-label={tr('chat.machine.aria', { name: r.label })} onClick={onClick} onKeyDown={onKeyDown}>
      <span className="ac-user-ref-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: semanticIconSvg('terminal', 12) }} />
      <span className="ac-user-ref-raw">@</span>{r.label}<i className={`ac-where-dot ac-machine-dot is-${machineDot(view)}`} aria-hidden="true" />
    </span>
    <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} side="bottom" className="ac-machine-pop" ariaLabel={tr('chat.machine.aria', { name: r.label })} portalAttrs={{ 'data-testid': 'machine-pop' }}>
      <div className="ac-machine-pop-head">
        <strong className="ac-machine-pop-name">{model.name}</strong>
        {model.statusLabel && <span className={`ui-chip ui-chip--status${model.tone === 'neutral' ? '' : ` ui-chip--${model.tone}`}`} data-tone={model.tone}>{model.statusLabel}</span>}
      </div>
      {model.reason && <p className="ac-machine-pop-note">{model.reason}</p>}
      {!model.missing && <dl className="ac-machine-pop-rows">
        {model.os && <><dt>{tr('chat.machine.os')}</dt><dd>{model.os}</dd></>}
        {model.alias && <><dt>{tr(model.direct ? 'cloud.machines.ip.label' : 'cloud.machines.alias')}</dt><dd>{model.alias}</dd></>}
      </dl>}
      {model.checked && <p className="ac-machine-pop-checked">{model.checked}</p>}
      <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm ac-machine-pop-foot" data-machine-manage="" onClick={() => { setOpen(false); openMachineSettings() }}>{tr('cloud.where.manage')}</button>
    </Popover>
  </>
}

/** 工具摘要胶囊前面的「在 X 上」：静态芯片，不可点。点同 @机器芯片（machineDot：没授权跑命令的不给绿点） */
export function MachineOnChip({ name, view }: { name: string; view?: CloudMachineView }): JSX.Element {
  const tr = useT()
  return <span className="ui-chip ac-machine-on" data-kind="machine"><i className={`ac-where-dot ac-machine-dot is-${machineDot(view)}`} aria-hidden="true" />{tr('cloud.tool.onMachine', { name })}</span>
}
