// 崩溃报告卡片（2026-10-12）：上次运行记下了崩溃 / 错误时，下次启动在右下角给一张小卡片。
// 渐进式披露：一级只有一句话 + 「查看并发送」「忽略」；点「查看并发送」才展开报告全文预览和「复制」「用邮件发送」。
// 不自动上传任何东西 —— 发送 = 主进程拼好 mailto 交给系统邮件软件（收件人写死在主进程，见 crashReportsHost.ts）。
// 首启选择页还在时不弹（那一页是用户第一次看到这个软件，别在它上面叠一张「出问题了」）。
import { useEffect, useState } from 'react'
import { useT } from '../../i18n.ts'
import { usePrefsLive } from '../../prefsLive'
import { RootMark } from '../../ui/RootMark'
import { shouldShowFirstRunChoice } from '../../../../shared/firstRunChoice'

interface Pending { id: string; at: string; kind: string; summary: string }

export function CrashReportCard(): JSX.Element | null {
  const tr = useT()
  const prefs = usePrefsLive()
  const [items, setItems] = useState<Pending[]>([])
  const [preview, setPreview] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    void window.api.crash.pending().then(setItems).catch(() => {})
  }, [])

  if (!prefs || shouldShowFirstRunChoice(prefs) || items.length === 0) return null
  const latest = items[0]
  const close = (): void => {
    void window.api.crash.dismiss(items.map((i) => i.id))
    setItems([])
  }
  return (
    <div className="crash-card" role="alert" data-crash-card>
      <RootMark name="crash-card" />
      <div className="crash-head">
        <span className="crash-title">{tr('settings.crash.title')}</span>
        <span className="crash-sum">{latest.summary}</span>
      </div>
      {preview !== null && (
        <>
          <div className="crash-note">{tr('settings.crash.previewNote')}</div>
          <pre className="crash-pre" data-crash-preview>{preview}</pre>
        </>
      )}
      <div className="crash-actions">
        {preview === null ? (
          <button type="button" className="crash-btn ui-btn ui-btn--primary" data-crash="open" onClick={() => void window.api.crash.text(latest.id).then((t) => setPreview(t ?? ''))}>
            {tr('settings.crash.send')}
          </button>
        ) : (
          <>
            <button type="button" className="crash-btn ui-btn" data-crash="copy" onClick={() => void window.api.crash.copy(latest.id).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) })}>
              {copied ? tr('settings.crash.copied') : tr('settings.crash.copy')}
            </button>
            <button type="button" className="crash-btn ui-btn ui-btn--primary" data-crash="email" onClick={() => void window.api.crash.email(latest.id).then(() => setItems([]))}>
              {tr('settings.crash.email')}
            </button>
          </>
        )}
        <button type="button" className="crash-btn ui-btn" data-crash="dismiss" onClick={close}>{tr('settings.crash.dismiss')}</button>
      </div>
    </div>
  )
}
