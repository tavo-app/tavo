import { useId } from 'react'
import { useT } from '../i18n.ts'

// 标题旁的说明「?」（2026-11-02，设置页说明收进「?」；15a 信息分层：说明是 L1，悬停 / 聚焦预览，点一下固定 = L2）。
// 浮层不自己画：交给全局 Tooltip（data-tip 悬停 360ms 出现、键盘聚焦出现；data-tip-pin 点住；data-tip-prose 左对齐段落）。
// 读屏：按钮名「关于 X 的说明」，说明正文经 aria-describedby 挂上（hidden 元素也能被引用）。
export function HelpTip({ text, label, className }: { text: string; label: string; className?: string }): JSX.Element {
  const id = useId()
  const t = useT()
  return (
    <button
      type="button"
      className={className ? `ui-help ${className}` : 'ui-help'}
      aria-label={t('misc.help.about', { name: label })}
      aria-describedby={id}
      data-tip={text}
      data-tip-pin=""
      data-tip-prose=""
      // 放在 <label> / <summary> 里时，别让点「?」顺带切换开关或展开
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      <span aria-hidden="true">?</span>
      <span id={id} hidden>
        {text}
      </span>
    </button>
  )
}
