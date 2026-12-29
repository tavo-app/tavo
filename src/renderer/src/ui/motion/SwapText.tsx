// 文案淡化替换（2026-11-26，状态过渡小件）：一句状态文案换成另一句时，旧的上移淡出、新的淡入，不再一帧换掉。
//   <span className="ac-tsum-text"><SwapText text={model.label} /></span>
//
// · 只有数字变（「已运行 3 步」→「已运行 4 步」）不播淡化，数字自己滚（RollingNumber）——
//   流式过程里计数一直在跳，每跳一次整句闪一下会很吵。判据在 rollText.ts 的 textSkeleton。
// · 首次渲染不播；减弱动态效果时不播（退场层直接不显示）。
// · 退场的旧文字画在伪元素里（content: attr(data-t)，这层 aria-hidden），不进 textContent、读屏不念 —— 任何时刻读到的都只有当前这一句。
// · **宽度不做过渡**：新文案立刻决定宽度，旧文案是叠在上面的绝对定位层。外层要自己负责裁切
//   （有 overflow: hidden 的话旧文案超出的部分会被裁掉）。新文案是普通行内文字，省略号照常生效。
// · **接力（carry）**：同一句状态有时不是原地更新，而是换了个地方重新挂出来（对话摘要胶囊：「正在思考…」是列表末尾的占位，
//   工具一开跑它就换成那一轮里面的胶囊，而且从 div 变成 button）。重挂的新实例不知道上一句是什么，又成了一帧换掉。
//   给同一个 carry 标识，新实例就接着旧实例最后显示的那句换。同一时刻同一个标识只该有一个实例。
// · **在 <SmoothWidth truncate> 里数字不滚**（2026-12-09）：截断档里只许有纯行内文字（省略号藏不住滚动数字那层，SmoothWidth.tsx 文件头），
//   RollingNumber 原样输出文字；没有「数字自己滚」这条路了，只变数字时也整句淡化替换。
import { useContext, useEffect, useRef, useState, type JSX } from 'react'

import { RollingNumber } from './RollingNumber.tsx'
import { swapInitFrom, swapNext, swapSettled, type SwapCarry } from './rollText.ts'
import { PlainInlineText } from './SmoothWidth.tsx'

const carries = new Map<string, SwapCarry>()

export function SwapText({ text, className, carry }: { text: string; className?: string; carry?: string }): JSX.Element {
  const plain = useContext(PlainInlineText)
  const [s, setS] = useState(() => swapInitFrom(text, carry ? carries.get(carry) : undefined, performance.now(), !plain))
  // 渲染期间按 props 推导状态（React 认可的写法）：比 effect 少一帧「新旧都没画对」的闪烁
  const next = swapNext(s, text, !plain)
  if (next !== s) setS(next)
  const mine = useRef<SwapCarry | null>(null)
  useEffect(() => {
    if (!carry) return
    const rec: SwapCarry = { text, live: true, at: 0 }
    mine.current = rec
    carries.set(carry, rec)
    return () => { rec.live = false; rec.at = performance.now(); mine.current = null }
    // text 不进依赖：文案变了只更新记录（下面那个 effect），不重新登记
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carry])
  useEffect(() => { if (mine.current) mine.current.text = text }, [text])
  return (
    <span className={`ui-swap${className ? ' ' + className : ''}`}>
      {next.prev !== null && (
        <span key={'o' + next.n} className="ui-swap-out" data-t={next.prev} aria-hidden="true"
          onAnimationEnd={(e) => { if (e.target === e.currentTarget) setS(swapSettled) }} />
      )}
      <RollingNumber key={'i' + next.n} text={next.cur} className={next.n > 0 ? 'ui-swap-in' : undefined} />
    </span>
  )
}
