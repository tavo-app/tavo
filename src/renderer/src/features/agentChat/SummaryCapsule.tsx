// 摘要胶囊（2026-11-01 起最前面是像素猫，取代原来的「列表图标」和独立的「正在处理…」行）。
// 长什么样全由 capsuleModel.ts 决定（有单测）；这里只管画。可展开 = 按钮；不可展开（思考 / 重试 / 恢复 / 排队）= 无交互的状态行。
import { Dango } from '../../ui/mascot/Dango'
import { ChevronRightIcon } from '../../ui/Icons'
import { useT } from '../../i18n.ts'
import { SwapText } from '../../ui/motion/SwapText.tsx'
import type { CapsuleModel } from './capsuleModel.ts'
import { MachineOnChip } from './MachineChip'
import { spreadSubjects } from '../../../../shared/execSubject.ts'
import { SubjectChips } from './SubjectChips'
import type { PluginInfo } from '../../../../shared/types'
import { useCloudMachineViews } from './useCloudMachineViews.ts'

export function SummaryCapsule({ model, expanded, listId, onToggle, carry, lead, plugins }: {
  model: CapsuleModel
  expanded: boolean
  /** 展开后明细区的 id（aria-controls） */
  listId?: string
  onToggle: () => void
  /** 文案接力标识（ui/motion/SwapText 的 carry）。**只给正在跑的那一个胶囊**：它会在「列表末尾的占位」和「那一轮里面」之间换位置、
   *  在 div 和 button 之间换标签，每次都是重挂；有了它，重挂后的文案接着上一句淡化，不是一帧换掉 */
  carry?: string
  /** 用时那一截（「正在处理 12 秒」），写在文案前面；秒数在走，不进淡化替换。`only` = 只写它（明细正开着，不重复说在做什么） */
  lead?: { text: string; wait?: string; only?: boolean }
  plugins?: readonly PluginInfo[]
}): JSX.Element {
  const tr = useT()
  const views = useCloudMachineViews()
  // 云端执行：摘要前加「在 X 上」；机器库里认不出（已删）就写 id
  const view = model.machine ? views.find(v => v.id === model.machine) : undefined
  const machineName = view?.machine?.name ?? model.machine
  const pill = (
    <span className={model.expandable ? 'ac-tsum-pill' : 'ac-tsum-pill is-flat'}>
      <Dango state={model.cat} size={22} className="ac-tsum-cat" />
      {model.machine && <MachineOnChip name={machineName!} view={view} />}
      <span className="ac-tsum-text">
        {lead && <span className="ac-tsum-time">{lead.text}</span>}
        {lead?.wait && <span className="ac-tsum-wait">{lead.wait}</span>}
        {!lead?.only && <span className="ac-tsum-say"><SwapText text={model.label} carry={carry} /></span>}
      </span>
      {model.who && !lead?.only && <SubjectChips items={spreadSubjects(model.who)} plugins={plugins} />}
      {model.failed > 0 && <span className="ac-tsum-fail">{tr('chat.ml.sumFailed', { n: model.failed })}</span>}
      {model.expandable && <ChevronRightIcon size={12} className="ac-tsum-chev" />}
    </span>
  )
  const running = model.shine ? '' : undefined
  const note = model.folderCreated && model.machine
    ? <div className="ac-tsum-note" role="status">{tr('cloud.tool.folderCreated', { name: machineName!, path: model.folderCreated })}</div> : null
  if (!model.expandable) {
    return <><div className="ac-tsum" data-running={running} data-kind={model.kind} role="status" aria-live="polite">{pill}</div>{note}</>
  }
  return (
    <>
      <button type="button" className="ac-tsum" data-running={running} data-kind={model.kind}
        aria-expanded={expanded} aria-controls={expanded ? listId : undefined} onClick={onToggle}>
        {pill}
      </button>
      {note}
    </>
  )
}
