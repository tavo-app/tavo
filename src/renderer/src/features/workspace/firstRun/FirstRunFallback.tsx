// 首启面板内容区出错时的兜底（2026-11-28 发版前修复 R2）。FirstRunShell 用 ErrorBoundary 把中间与页脚包在一起，出错换成这里。
//
// 准入铁律（复核时单独看这个文件）：出错时宁可挡着让用户重载，也不能变成「没确认就进去了」——
//   · 不调 prefs:firstRunDone、不碰主进程能力（准入闸、偏好一样都不动；只读启动时同步拿到的版本号 window.api.build）；
//   · 不释放 #root 的 inert（画布照旧挡在后面）；
//   · 不另开 portal：就在首启那一个 portal 的面板里，标题行照旧（读屏先念面板标题）；没有「跳过」。
// 出路：第一次 =「重新加载」（整窗重来，首启照常从头问一遍）。重载后还错（firstRunCrash 的计数 ≥ 2，sessionStorage 跨重载留着，
// 渲染成功一次就清零）= 第二档说法（退出重开 / 更新到最新版）＋「复制错误信息」（navigator.clipboard，给用户转给我们，界面上不显示原文）。
// sectionBoundaryWiring.test.mjs 与 firstRunCrash.test.ts 扫本文件钉着上面几条。
// 版式沿用骨架的两块：中间一行说明（Notice，底中性、色只给图标）、页脚按钮（重新加载是主按钮 .ui-btn --primary --lg，复制是次按钮）。
import { useEffect, useState } from 'react'
import { Notice } from '../../../ui/Notice'
import { SwapText } from '../../../ui/motion/SwapText'
import { useT } from '../../../i18n.ts'
import { crashReport, peekFirstRunCrash, recordFirstRunCrash } from './firstRunCrash.ts'

const session = (): Storage | undefined => { try { return window.sessionStorage } catch { return undefined } }

export function FirstRunFallback({ error }: { error: Error }): JSX.Element {
  const t = useT()
  // 挂一次记一次：重载后又走到这里就是第 2 次。渲染时只读（React 出错恢复时会把兜底多渲染一遍，读写放在渲染里会一次记两下），
  // 提交后才写回（effect 只跑一次）
  const [count] = useState(() => peekFirstRunCrash(session()) + 1)
  useEffect(() => { recordFirstRunCrash(session(), count) }, [count])
  const [copied, setCopied] = useState<'idle' | 'ok' | 'fail'>('idle')
  const again = count >= 2
  const copy = (): void => {
    const text = crashReport(error, window.api?.build?.version ?? '?', count)
    void navigator.clipboard.writeText(text).then(() => setCopied('ok'), () => setCopied('fail'))
  }
  return (
    <>
      <div className="fr-main" data-first-run-fail={again ? 'again' : 'first'}>
        <Notice tone="error" className="ui-section-fail">{t(again ? 'dialogs.error.firstRunAgain' : 'dialogs.error.firstRun')}</Notice>
      </div>
      <div className="fr-foot onb-actions">
        <button type="button" className="ui-btn ui-btn--primary ui-btn--lg" onClick={() => location.reload()}>{t('dialogs.error.reload')}</button>
        {again && (
          <button type="button" className="ui-btn ui-btn--lg" data-first-run-copy="" onClick={copy}>
            <SwapText text={t(copied === 'ok' ? 'dialogs.error.copied' : copied === 'fail' ? 'dialogs.error.copyFailed' : 'dialogs.error.copyInfo')} />
          </button>
        )}
      </div>
    </>
  )
}
