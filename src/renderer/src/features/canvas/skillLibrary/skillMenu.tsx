// 技能库的右键菜单（2026-12-21）：五页里点到同一个 skill，出来的是同一份。
import type { CanvasMenuItem } from '../../../ui/CanvasContextMenu'
import type { useT } from '../../../i18n.ts'
import type { SkillInfo } from '../../../../../shared/types'
import { DOMAINS, SUBDOMAINS } from '../../../../../shared/scenarioTaxonomy.ts'
import { isSubdomainId, placeSkill } from '../../../../../shared/skillPlacement.ts'
import { isExemptSkill } from '../../../../../shared/skillExposure'
import { CheckIcon } from '../../../ui/Icons'
import type { SkillLib } from './useSkillLibrary.ts'

export type TFn = ReturnType<typeof useT>
const noop = (): void => undefined
const SEP: CanvasMenuItem = { sep: true, label: '', onClick: noop }
const tick = (on: boolean): { icon?: JSX.Element } => (on ? { icon: <CheckIcon size={12} /> } : {})

export interface SkillMenuDeps {
  t: TFn
  lib: SkillLib
  openFile: (skillPath: string) => void
  editMeta: (skillPath: string) => void
  /** 新建一个分类，建好后把这个 skill 放进去 */
  newCategoryFor: (skillPath: string) => void
  goConflicts: (skillPath: string) => void
}

export function skillMenu(skill: SkillInfo, d: SkillMenuDeps, opts: { map?: boolean } = {}): CanvasMenuItem[] {
  const { t, lib } = d
  const open: CanvasMenuItem = { label: t('panels.skill.usage.open'), testId: 'skill-open', onClick: () => d.openFile(skill.path) }
  const place: CanvasMenuItem[] = opts.map ? [placeItem(skill, d)] : []
  const s = lib.byPath.get(skill.path)
  if (!s) return [open, ...place, SEP, { label: t('panels.skill.lib.pluginOnly'), disabled: true, onClick: noop }]

  const hits = lib.world.hits.get(s.path) ?? 0
  const on = lib.exposed(s.path)
  const own = !!lib.expo?.exposure[s.path]
  const expose: CanvasMenuItem[] = isExemptSkill(s.path)
    ? [{ label: t('panels.skill.exposeLabel'), hint: t('panels.skill.exposeExempt'), disabled: true, onClick: noop }]
    : [
        { label: on ? t('panels.skill.lib.toNamed') : t('panels.skill.lib.toAuto'), testId: 'skill-expose', onClick: () => void lib.act.expose(s, on ? 'off' : 'on') },
        ...(own ? [{ label: t('panels.skill.exposeReset'), testId: 'skill-expose-reset', onClick: () => void lib.act.expose(s, null) }] : [])
      ]
  return [
    open,
    {
      label: t('panels.skill.lib.putIn'), testId: 'skill-cat', onClick: noop,
      sub: [
        ...lib.categories.map((c) => ({ label: c, ...tick(s.category === c), onClick: () => void lib.act.assign(s.path, c) })),
        ...(lib.categories.length ? [SEP] : []),
        { label: t('panels.skill.lib.newCatMore'), testId: 'skill-cat-new', onClick: () => d.newCategoryFor(s.path) },
        ...(s.category ? [{ label: t('panels.skill.lib.takeOut'), testId: 'skill-cat-out', onClick: () => void lib.act.assign(s.path, null) }] : [])
      ]
    },
    ...place,
    ...(hits ? [{ label: t('panels.skill.lib.fixConflict'), hint: t('panels.skill.lib.severeN', { n: hits }), testId: 'skill-fix', onClick: () => d.goConflicts(s.path) }] : []),
    SEP,
    ...expose,
    { label: s.disabled ? t('panels.skill.enable') : t('panels.skill.disable'), hint: s.disabled ? undefined : t('panels.skill.thisAppOnly'), tip: s.disabled ? undefined : t('panels.skill.usage.disTip'), testId: 'skill-disable', onClick: () => void lib.act.disable(s, !s.disabled) },
    SEP,
    { label: t('scenarioPacks.editSkillTitle'), testId: 'skill-edit', onClick: () => d.editMeta(s.path) },
    { label: t('panels.skill.copy'), testId: 'skill-copy', onClick: () => { lib.setClip({ path: s.path, name: s.name }); lib.say(t('panels.skill.copied', { name: s.name })) } },
    { label: t('panels.skill.reveal'), onClick: () => void window.api.fs.showInFolder(s.path) },
    SEP,
    {
      // 确认放在二级里：不弹系统对话框，也不会一下点错就删
      label: t('panels.skill.lib.trash'), danger: true, testId: 'skill-trash', onClick: noop,
      sub: [
        { label: t('panels.skill.lib.trashSure', { name: s.name }), group: true, onClick: noop },
        { label: t('panels.skill.lib.trashYes'), desc: s.path, danger: true, testId: 'skill-trash-yes', onClick: () => void lib.act.trash(s) }
      ]
    }
  ]
}

function placeItem(skill: SkillInfo, { t, lib }: SkillMenuDeps): CanvasMenuItem {
  const now = placeSkill(skill, lib.domains)
  return {
    label: t('panels.skill.map.move'), testId: 'skill-place', onClick: noop,
    sub: [
      ...(isSubdomainId(lib.domains[skill.path]) ? [{ label: t('panels.skill.map.auto'), testId: 'skill-place-auto', onClick: () => void lib.act.place(skill, null) }, SEP] : []),
      ...DOMAINS.flatMap((d) => [
        { label: t(d.label), group: true, onClick: noop },
        ...SUBDOMAINS.filter((s) => s.domain === d.key).map((s) => ({ label: t(s.title), ...tick(now.includes(s.id)), testId: `place-${s.id}`, onClick: () => void lib.act.place(skill, s.id) }))
      ])
    ]
  }
}
