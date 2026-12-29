import { useT } from '../../i18n.ts'
import { StatusDangoView, type Props } from './StatusDangoView'
import { STATUS_DANGO_LABEL } from './statusDangoModel.ts'

// 状态团子（主窗口用）：画法全在 StatusDangoView（灵动岛也用它），这里只补上读屏名。
// 脸 / 颜色 / 角标怎么对应状态见 statusDangoModel.ts。
export function StatusDango(p: Props): JSX.Element {
  const tr = useT()
  return <StatusDangoView {...p} label={tr(STATUS_DANGO_LABEL[p.state])} />
}
