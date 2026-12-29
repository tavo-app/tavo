// AI 对话空态的团子 + 开场白。
//
// 这里原来是个 sparkle 图标，后来换成一句固定文案（图标只是「有个东西」，一句话能说清这软件是干什么的）。
// 2026-11-11 再改成**每开一个新对话随机一句**：这个位置用户一天要看十几次，固定文案看三天就成了背景板。
// 抽哪一句的规则在 shared/slogan.ts（纯函数，深夜另有两句）；这里只负责「挂载时抽一次、之后不再变」——
// 不能在 render 里直接抽，否则父组件每次重渲染文案都会跳一下。
import { useState } from 'react'
import { useT } from '../../i18n.ts'
import { Dango } from '../../ui/mascot/Dango'
import { pickSlogan, sloganKey, type SloganId } from '../../../../shared/slogan.ts'

/** 上一次抽到的那句（整个窗口共用）：连开两个对话时不出一模一样的开场白 */
let lastPicked: SloganId | null = null

/** fixed：固定说这一句（起步项目的空对话固定「说吧，我在」，设计稿 4.4）。固定那句不进「上一句」轮换，也不消耗随机 */
export function EmptySlogan({ fixed }: { fixed?: SloganId } = {}): JSX.Element {
  const tr = useT()
  const [id] = useState<SloganId>(() => {
    if (fixed) return fixed
    const next = pickSlogan(new Date().getHours(), Math.random(), lastPicked)
    lastPicked = next
    return next
  })
  return (
    <>
      <div className="ac-slogan-mascot"><Dango state="idle" size={48} /></div>
      <div className="ac-slogan">{tr(sloganKey(fixed ?? id) as 'chat.view.slogan.create')}</div>
    </>
  )
}
