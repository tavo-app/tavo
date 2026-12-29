// 局部错误边界（2026-11-28 发版前修复 R2）：一块界面渲染出错只坏这一块，不冒泡到 main.tsx 的根级边界把整窗（连终端）卸载成兜底页。
// 用在对话工作栏（每个对话一份）及其各页、插件抽屉；首启面板与角色头像有各自的兜底（FirstRunFallback / RoleFaceFallback），不走这里。
//
// 兜底长什么样：原位置一行 Notice（error，底中性、色只给图标）＋ 小号「重试」（.ui-btn --sm，reset 清掉错误让这一块重新挂载；
// 不 location.reload —— 那会把所有终端的视图连带重来一遍）。出现时淡入（.ui-section-fail，内容入场动画，后台照常播完）。
// 出错的原话不上界面（15a「失败提示写什么」：日志不给用户），只进日志：由 ErrorBoundary 的 componentDidCatch 打，带 label，崩溃报告据此分出是哪一块。
import type { ReactNode } from 'react'
import { ErrorBoundary } from './ErrorBoundary'
import { Notice } from './Notice'
import { useT } from '../i18n.ts'

export function SectionFallback({ reset, label }: { reset: () => void; label: string }): JSX.Element {
  const t = useT()
  return (
    <Notice tone="error" className="ui-section-fail ui-section-fail--row" data-section-fail={label}
      actions={<button type="button" className="ui-btn ui-btn--sm" onClick={reset}>{t('dialogs.error.retry')}</button>}>
      {t('dialogs.error.section')}
    </Notice>
  )
}

export function SectionBoundary({ label, children }: {
  /** 哪一块（进日志，也写在兜底的 data-section-fail 上），小写连字符 */
  label: string
  children: ReactNode
}): JSX.Element {
  return (
    <ErrorBoundary label={label} fallback={(_error, reset) => <SectionFallback reset={reset} label={label} />}>
      {children}
    </ErrorBoundary>
  )
}
