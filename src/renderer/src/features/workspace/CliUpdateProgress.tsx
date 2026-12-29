import type { CSSProperties, JSX } from 'react'
import { cliProgressView, type CliUpdateRow } from '../../../../shared/cliUpdates'
import { useT } from '../../i18n.ts'
import { RollingNumber } from '../../ui/motion/RollingNumber'
import { CLI_BAR_VERIFY_MAX, cliDisplayPct } from './cliUpdateView'

export function CliUpdateProgress({ progress, label, note }: {
  progress: CliUpdateRow['progress']
  /** 这条进度是在干什么（给读屏念的名字） */
  label: string
  /** 右侧百分比前面的补充读数（通知卡的「剩余约 N 秒」）；没有就不出，校验时也不出 */
  note?: string | null
}): JSX.Element {
  const tr = useT()
  const v = cliProgressView(progress)
  const pct = progress ? cliDisplayPct(progress.received, progress.total) : undefined
  const known = pct !== undefined
  const verifying = known && v.verifying
  const size = v.totalMb !== undefined
    ? tr('settings.cliUpdates.progress', { done: v.doneMb, total: v.totalMb })
    : tr('settings.cliUpdates.progressNoTotal', { done: v.doneMb })
  const shownPct = verifying ? CLI_BAR_VERIFY_MAX : pct ?? 0
  return <div className="cliupd-prog" data-cliupd-progress={known ? 'determinate' : 'indeterminate'}>
    <div className="cliupd-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={known && !verifying ? pct : undefined} aria-valuetext={size}
      data-indeterminate={known ? undefined : 'true'} data-verifying={verifying ? 'true' : undefined}>
      <i style={known ? { '--cliupd-p': shownPct / 100 } as CSSProperties : undefined} />
    </div>
    <div className="cliupd-meta">
      <RollingNumber text={size} />
      <span className="cliupd-meta-r">
        {verifying
          ? <span data-cliupd-verifying>{tr('settings.cliUpdates.verifying')}</span>
          : <>
              {note ? <span>{note}</span> : null}
              {known ? <RollingNumber text={`${pct}%`} /> : null}
            </>}
      </span>
    </div>
  </div>
}
