// 首启 v2 最后一步「派它第一件事」（任务 5；规格 demo renderOB 的 task 那段与 thumb()）。
// 三张任务卡 ＋「或者自己写一句」＋「交给」一行（agent 芯片 ＋ 模型与思考设置），选择只交给调用方（FirstRunV2 的本地状态）。
//
//   · 任务卡：「几样里选一样、每样自己是个看得见的样子」→ ui/OptionTiles 的预览形态（15e「四之二」），三张缩略图照 demo thumb() 用 CSS 画；
//     卡名按所选方式取 settings.guide.task.<view>.<n>k，完整一句（<view>.<n>）在选中后填进下面的输入框。
//   · 自己写一句：一动输入框就清掉卡片选中（自写优先，v2TaskText 也是这个口径）。
//   · agent 芯片：外观照对话输入框下面那颗 cliChip（AgentChatView 的 .ac-ctxbar-item.as-btn：品牌图标 ＋ 名字 ＋ 小箭头），
//     菜单行用同一份 cliMenuItemBase，走 ui/Menu（压在首启弹窗上面：data-over-dialog）。AgentChatView 本身不动。
//     **不替用户选**：只有恰好一家就绪时直接是它（v2AutoAgent，芯片不带箭头、不是按钮）；多家时空着写「选一个 CLI」，不预选、不挂推荐。
//   · 模型与思考设置：只用现成的 StartupModelPicker（ComposerSettings / ComposerPopover / EffortSlider），不另写弹层。
//     对话外没有输入框外框，ComposerPopover 的 composerFrameOf 退回芯片按钮本身当锚点，弹层照常贴着芯片开（实测见验收脚本）。
//     还没选 agent 时摆的是同一颗 ComposerSettings 的禁用态（没有 CLI 就没有模型清单可读；任务 6 起不再手抄它的触发按钮）。
import { useState } from 'react'
import { OptionTiles, type OptionTile } from '../../../ui/OptionTiles'
import { CliBrandIcon } from '../../../ui/CliBrandIcon'
import { ChevronDownIcon } from '../../../ui/Icons'
import { Menu, useMenuTrigger } from '../../../ui/Menu'
import type { MenuPoint } from '../../../ui/CanvasContextMenu'
import { useT } from '../../../i18n.ts'
import { v2AutoAgent, type V2View } from '../../../../../shared/firstRunV2'
import type { CliInfo } from '../../../../../shared/agentChat'
import { StartupModelPicker } from '../../agentChat/StartupModelPicker'
import { ComposerSettings } from '../../agentChat/ComposerSettings'
import type { StartupChoice } from '../../agentChat/startupParams'
import { cliMenuItemBase } from '../../agentChat/cliMenuItems'
import './taskStep.css'

export type TaskValue = {
  /** 点了第几张卡（没点 = undefined） */
  task?: 1 | 2 | 3
  /** 自己写的一句（可为空串） */
  own: string
  /** 用户在芯片菜单里选的那家（只有一家就绪时不用选） */
  agent?: string
  /** 模型与思考设置（StartupModelPicker 交出来的；没动过 = undefined，跟随 CLI） */
  choice?: StartupChoice
}

/** 交给谁：用户选过且还就绪 → 它；否则恰好一家就绪 → 它（v2AutoAgent）；其余不替用户选 */
export function taskAgent(picked: string | undefined, ready: readonly CliInfo[]): string | undefined {
  const ids = ready.map((c) => c.id)
  return picked && ids.includes(picked) ? picked : v2AutoAgent(ids)
}

/** 缩略图里的一根线：宽度走 data-w（taskStep.css 里一档一条规则） */
const L = ({ w, h }: { w: number; h?: boolean }): JSX.Element => <i data-w={w} data-h={h ? '' : undefined} />

/** 照 demo thumb()：分屏 = 小工具 / 番茄钟页 / 清单；画布 = 主页 / 流程图 / 两版并排 */
function TaskThumb({ view, i }: { view: V2View; i: 1 | 2 | 3 }): JSX.Element {
  if (view === 'split') {
    if (i === 1) return <span className="fr2-tb" data-k="doc"><em>1</em><L w={80} /><em>2</em><L w={65} /><em>3</em><L w={72} /></span>
    if (i === 2) return <span className="fr2-tb" data-k="page"><span className="fr2-tb-hero" /><L w={40} /><span className="fr2-tb-cta" /></span>
    return <span className="fr2-tb" data-k="list"><L w={45} h /><L w={90} /><L w={80} /><L w={86} /><L w={60} /></span>
  }
  if (i === 1) return <span className="fr2-tb" data-k="page"><span className="fr2-tb-hero" /><L w={70} /><L w={50} /><span className="fr2-tb-cta" /></span>
  if (i === 2) {
    return (
      <span className="fr2-tb" data-k="dia">
        {(['a', 'b', 'c'] as const).map((k) => <span key={k} className="fr2-tb-bx" data-k={k} />)}
        <span className="fr2-tb-ln" data-k="1" />
        <span className="fr2-tb-ln" data-k="2" />
      </span>
    )
  }
  return (
    <span className="fr2-tb" data-k="two">
      <span className="fr2-tb-pg"><span className="fr2-tb-hero" /><L w={70} /><L w={50} /></span>
      <span className="fr2-tb-pg"><span className="fr2-tb-hero" data-alt="" /><L w={60} /><L w={80} /></span>
    </span>
  )
}

export function TaskStep({ view, ready, value, onChange }: {
  view: V2View
  /** 已就绪的几家（首启只认内置三家） */
  ready: CliInfo[]
  value: TaskValue
  onChange: (v: TaskValue) => void
}): JSX.Element {
  const tr = useT()
  const [menuAt, setMenuAt] = useState<MenuPoint | null>(null)
  const trigger = useMenuTrigger(menuAt !== null)
  const agentId = taskAgent(value.agent, ready)
  const cur = ready.find((c) => c.id === agentId)
  const single = ready.length === 1

  const options: OptionTile[] = ([1, 2, 3] as const).map((i) => ({
    value: String(i),
    label: tr(`settings.guide.task.${view}.${i}k`),
    desc: tr(i === 3 && view === 'canvas' ? 'settings.guide.task.min2' : 'settings.guide.task.min'),
    preview: <TaskThumb view={view} i={i} />
  }))
  // 选了卡：输入框里是那张卡的完整一句；自己写过：就是自己写的
  const ownShown = value.task ? tr(`settings.guide.task.${view}.${value.task}`) : value.own

  const agentChip = single && cur ? (
    // 只有一家：直接是它，不是下拉（没得换）
    <span className="ac-ctxbar-item fr2-agent" data-nudge="agent" data-single="">
      <CliBrandIcon cliId={cur.id} bundled={cur.bundled} />
      <span className="ac-ctxbar-name">{cur.displayName}</span>
    </span>
  ) : (
    <button
      ref={trigger.ref}
      {...trigger.props}
      type="button"
      className="ac-ctxbar-item as-btn fr2-agent"
      data-nudge="agent"
      data-empty={cur ? undefined : ''}
      data-tip={menuAt ? undefined : tr('chat.view.swapCli')}
      onClick={(e) => {
        if (trigger.intent(e) === 'close') { setMenuAt(null); return }
        setMenuAt(trigger.pointOf(e.currentTarget))
      }}
    >
      {cur && <CliBrandIcon cliId={cur.id} bundled={cur.bundled} />}
      <span className="ac-ctxbar-name">{cur ? cur.displayName : tr('settings.guide.m.pickCli')}</span>
      <ChevronDownIcon size={10} />
    </button>
  )

  return (
    <div className="fr2-task" data-guide-task="">
      <OptionTiles
        options={options}
        value={value.task ? String(value.task) : null}
        onChange={(v) => onChange({ ...value, task: Number(v) as 1 | 2 | 3, own: '' })}
        variant="preview"
        ariaLabel={tr('settings.guide.task.h')}
        hook={{ 'data-nudge': 'options' }}
      />
      <input
        className="ui-input ui-input--lg fr2-own"
        value={ownShown}
        placeholder={tr('settings.guide.task.own')}
        aria-label={tr('settings.guide.task.own')}
        onChange={(e) => onChange({ ...value, own: e.target.value, task: undefined })}
      />
      <div className="fr2-who">
        <span className="fr2-who-l">{tr('settings.guide.task.who')}</span>
        <span className="fr2-chips">
          {agentChip}
          {cur ? (
            <StartupModelPicker
              key={cur.id}
              cli={cur}
              cwd=""
              cloudAllowed={false}
              onCloudChange={() => {}}
              choice={value.choice}
              disabled={false}
              onChange={(choice) => onChange({ ...value, choice })}
            />
          ) : (
            // 还没选 agent：就是那颗 ComposerSettings 的禁用态（没有 CLI 就读不到模型清单）；外层同 StartupModelPicker 的 .ac-model-execution
            <span className="ac-model-execution"><ComposerSettings label={tr('chat.model.followCli')} disabled>{null}</ComposerSettings></span>
          )}
        </span>
        <span className="fr2-where">{tr('settings.guide.task.where')}</span>
      </div>
      {menuAt && (
        <Menu
          {...menuAt}
          ariaLabel={tr('chat.view.swapCli')}
          returnFocusTo={trigger.ref}
          portalAttrs={{ 'data-over-dialog': '' }}
          onClose={() => setMenuAt(null)}
          items={ready.map((cli) => ({
            ...cliMenuItemBase({ cli, current: cli.id === agentId }),
            // 换了一家：模型清单是那家的，原来的模型选择作废（跟随 CLI）
            onClick: () => onChange({ ...value, agent: cli.id, choice: cli.id === agentId ? value.choice : undefined })
          }))}
        />
      )}
    </div>
  )
}
