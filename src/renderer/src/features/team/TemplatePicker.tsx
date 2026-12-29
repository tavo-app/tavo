// 「从模板开始」里选模板（选项瓷片第 3 期 a，2026-11-21；契约 docs/architecture/15e-选项瓷片契约.md）。
// 以前是个下拉，选项文字是「名字（岗位一串）」，看不出谁先谁后。现在每个模板是一张预览形态的瓷片：上半部画「岗位先后」小示意图
// （TemplateFlowSketch），下面是名字与岗位名单。内置 3 个 + 自建最多 20 个，按契约第一节：
//   · 总数 ≤ 6（PICK_GRID_MAX）→ 选项瓷片预览形态（每张自己就是个看得见的样子：这个团队怎么排）
//   · 总数 > 6 → 行式单选 RadioList（行头放同一张小示意图，自带限高滚动），不让瓷片叠成一长列
// 选模板没有任何副作用（真派活要填目标、点「派」、再过批次确认卡），所以用 follow：方向键移动即选中，和原来的下拉一样随手。
import type { TeamTemplate } from '../../../../shared/teamTemplates'
import { useT } from '../../i18n.ts'
import { OptionTiles, type OptionTile } from '../../ui/OptionTiles'
import { PICK_GRID_MAX } from '../../ui/optionTilesModel.ts'
import { RadioList } from '../../ui/RadioList'
import { TemplateFlowSketch } from './TemplateFlowSketch'

export function TemplatePicker({ templates, value, onChange, labelId }: {
  templates: readonly TeamTemplate[]
  value: string
  onChange: (id: string) => void
  /** 组名取外面那行「模板」文字的 id（不把整块区域读成组名） */
  labelId: string
}): JSX.Element {
  const tr = useT()
  const nameOf = (t: TeamTemplate): string => t.name ?? (t.id === 'research' ? tr('teamUi.tpl.builtin.research') : t.id === 'code' ? tr('teamUi.tpl.builtin.code') : t.id === 'video' ? tr('teamUi.tpl.builtin.video') : t.id)
  /** 内置的短视频要装视频导演台才派得动：放在名字下面的小标记里，不再挤进名字被省略号吃掉 */
  const noteOf = (t: TeamTemplate): string | undefined => (t.name === undefined && t.id === 'video' ? tr('teamUi.tpl.needsDirector') : undefined)
  const rolesOf = (t: TeamTemplate): string => t.agents.map((a) => a.role).join(' / ')

  if (templates.length <= PICK_GRID_MAX) {
    const options: OptionTile[] = templates.map((t) => ({ value: t.id, label: nameOf(t), tag: noteOf(t), desc: rolesOf(t), preview: <TemplateFlowSketch agents={t.agents} /> }))
    return <OptionTiles variant="preview" options={options} value={value} onChange={onChange} ariaLabelledBy={labelId} hook={{ 'data-testid': 'tm-tpl-pick' }} />
  }
  return (
    <div data-testid="tm-tpl-pick">
      <RadioList
        ariaLabelledBy={labelId}
        value={value}
        onChange={onChange}
        options={templates.map((t) => ({
          value: t.id,
          text: nameOf(t),
          label: nameOf(t),
          leading: <TemplateFlowSketch agents={t.agents} size="row" />,
          sub: [rolesOf(t), noteOf(t)].filter(Boolean).join(' · '),
          hook: { 'data-tpl': t.id }
        }))}
      />
    </div>
  )
}
