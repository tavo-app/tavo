// 权限屏 P「两档差在哪」展开后的三家对照表（首启 C 期任务 2；设计稿 docs/superpowers/specs/2026-11-25-首次启动引导-design.md 4.2）。
// 表头两列和瓷片同名（settings.perm.tier.standard / open，permissionTierTile 用的也是这两个键），三行是三家 AI（品牌名不翻），
// 表下一行注。选中的那一档整列文字提亮（data-on），不加新色、不加新图形。样式在 workspace.css「首启选择页」。
// full 三态（2026-12-18 v2 终审 I1）：true = 选了放开、false = 选了标准、缺省 = 还没选（v2 不预选）→ 两列都不亮。
import { useT } from '../../../i18n.ts'

const ROWS = [
  { name: 'Claude Code', std: 'settings.firstRun.diff.claudeStd', open: 'settings.firstRun.diff.claudeOpen' },
  { name: 'Codex', std: 'settings.firstRun.diff.codexStd', open: 'settings.firstRun.diff.codexOpen' },
  { name: 'TAVO harness', std: 'settings.firstRun.diff.ompStd', open: 'settings.firstRun.diff.ompOpen' }
] as const

export function PermDiff({ full }: { full?: boolean }): JSX.Element {
  const tr = useT()
  return (
    <div className="frc-diff">
      <table className="frc-diff-table">
        <thead>
          <tr>
            <td />
            <th scope="col" data-on={full === false ? '' : undefined}>{tr('settings.perm.tier.standard')}</th>
            <th scope="col" data-on={full === true ? '' : undefined}>{tr('settings.perm.tier.open')}</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((r) => (
            <tr key={r.name}>
              <th scope="row">{r.name}</th>
              <td data-on={full === false ? '' : undefined}>{tr(r.std)}</td>
              <td data-on={full === true ? '' : undefined}>{tr(r.open)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="frc-diff-note">{tr('settings.firstRun.diff.note')}</p>
    </div>
  )
}
