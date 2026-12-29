// 助理对话的专属零件（v2，D13A，交互稿 docs/reports/2026-10-22-personal-assistant-v2-prototype.html）：
// 空白时的开场句 + 3 个起手气泡、头部「⋯」菜单的条目。
// 对话视图（AgentChatView / MessageList）只在助理分支里摆它们；普通画板对话一处都不经过这里。
import { useT } from '../../i18n.ts'
import type { T } from '../../../../shared/i18n/index.ts'
import type { ChatModelOption } from '../../../../shared/agentChat.ts'
import { CheckIcon, ClockIcon, SparkleIcon } from '../../ui/Icons'
import { SemanticIcon } from '../../ui/SemanticIcons'
import type { CanvasMenuItem } from '../../ui/CanvasContextMenu'
import { StarterChips } from '../agentChat/StarterChips'
import { effortLabel } from '../agentChat/effortLabel'
import './assistant.css'

const STARTERS = [
  { label: 'assistant.start.remember', prefix: 'assistant.start.rememberPrefix', icon: <SparkleIcon size={14} /> },
  { label: 'assistant.start.remind', prefix: 'assistant.start.remindPrefix', icon: <ClockIcon size={14} /> },
  { label: 'assistant.start.wiki', prefix: 'assistant.start.wikiPrefix', icon: <SemanticIcon kind="read" size={14} /> }
] as const

/** 空白时：一句开场 + 3 个起手气泡。点气泡把开头填进输入框、不直接发（D16A）；无痕时只有一句话（记不了东西，气泡没意义） */
export function AssistantEmpty({ incognito, onStart }: { incognito: boolean; onStart: (prefix: string) => void }): JSX.Element {
  const t = useT()
  return (
    <div className="asst-start">
      <div className="asst-hello">{t(incognito ? 'assistant.chat.helloIncognito' : 'assistant.chat.hello')}</div>
      {!incognito && (
        <StarterChips
          ariaLabel={t('assistant.start.aria')}
          chips={STARTERS.map((s) => ({ label: t(s.label), icon: s.icon, onClick: () => onStart(t(s.prefix)) }))}
        />
      )}
    </div>
  )
}


const noop = (): void => {}

/** 头部「⋯」：历史对话 / 用哪个 AI ▸ / 模型 ▸ / 打开助理文件夹（D13A）。子菜单由对话视图按会话状态算好传进来 */
export function assistantMenuItems(t: T, m: {
  openHistory: () => void
  cli: { items: CanvasMenuItem[]; current: string }
  model: { items: CanvasMenuItem[]; current: string }
  reveal: () => void
}): CanvasMenuItem[] {
  return [
    { label: t('assistant.menu.history'), testId: 'asst-menu-history', onClick: m.openHistory },
    { sep: true, label: '', onClick: noop },
    { label: t('assistant.menu.ai'), hint: m.cli.current, sub: m.cli.items, disabled: !m.cli.items.length, testId: 'asst-menu-ai', onClick: noop },
    { label: t('assistant.menu.model'), hint: m.model.current, sub: m.model.items, disabled: !m.model.items.length, testId: 'asst-menu-model', onClick: noop },
    { sep: true, label: '', onClick: noop },
    { label: t('assistant.menu.reveal'), testId: 'asst-menu-reveal', onClick: m.reveal }
  ]
}

/** 「模型 ▸」子菜单：模型一组、思考强度一组（这个模型有档位时才有），当前那项打勾。model / effort 为空串 = 默认（跟随 CLI） */
export function modelMenuItems(t: T, o: {
  models: readonly ChatModelOption[]
  levels: readonly { id: string; label: string }[]
  model: string
  effort: string
  loading: boolean
  onModel: (id: string) => void
  onEffort: (id: string) => void
}): CanvasMenuItem[] {
  const check = <CheckIcon size={12} />
  const items: CanvasMenuItem[] = [{ label: t('assistant.menu.model'), group: true, onClick: noop }]
  items.push({ label: t('chat.model.followCli'), icon: o.model === '' ? check : undefined, onClick: () => o.onModel('') })
  if (o.loading && !o.models.length) items.push({ label: t('assistant.menu.loading'), disabled: true, onClick: noop })
  for (const m of o.models) items.push({ label: m.label, icon: o.model === m.id ? check : undefined, onClick: () => o.onModel(m.id) })
  if (o.levels.length) {
    items.push({ sep: true, label: '', onClick: noop }, { label: t('assistant.menu.effort'), group: true, onClick: noop })
    items.push({ label: t('chat.effort.followModel'), icon: o.effort === '' ? check : undefined, onClick: () => o.onEffort('') })
    for (const l of o.levels) items.push({ label: effortLabel(t, l.id, o.levels), icon: o.effort === l.id ? check : undefined, onClick: () => o.onEffort(l.id) })
  }
  return items
}
