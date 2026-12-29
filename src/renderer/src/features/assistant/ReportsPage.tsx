// 汇报页（助理面板的第三个页签）：定时任务每次跑完，宿主把结果复制到助理目录的「定时任务/」，这里按时间倒序列出来。
// 一行 = 任务名 + 结果状态 + 一句摘要（成功取结果开头、失败给原因）+ 时间；未读的行前面有点，点开即读。
// 点一行：有文字结果就直接在预览弹窗里打开；没有（多半失败了）就展开看原因，可以再看运行记录。
// 数据与未读都来自 assistantReports.ts（主进程 scheduleReports.ts 写、读），**不进项目状态机**。
import { useMemo, useState } from 'react'
import { useLang, useT } from '../../i18n.ts'
import type { ScheduleReport } from '../../../../shared/scheduleReports.ts'
import { FolderOpenIcon } from '../../ui/Icons'
import { HelpTip } from '../../ui/HelpTip.tsx'
import { whenMsg } from '../schedule/scheduleFormat.ts'
import { markReportsRead, useScheduleReports } from './assistantReports.ts'
import { requestAssistantFile } from './assistantUi.ts'
import { BRIEF_ERROR_KEY, FILE_CHIPS_MAX, aiNameOf, OUTCOME_TONE, directOpenOf, lineViewOf, statusKeyOf, titleOf } from './reportsFacts.ts'
import './assistant.css'

export function ReportsPage(): JSX.Element {
  const tr = useT()
  const lang = useLang()
  const { reports, unread } = useScheduleReports()
  const [sel, setSel] = useState<string | null>(null)
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, [])
  const now = Date.now()

  const whenOf = (ms: number): string => { const m = whenMsg(ms, now, tz, lang); return tr(m.key, m.params) }
  const open = (r: ScheduleReport): void => {
    markReportsRead([r.id])
    const p = directOpenOf(r)
    if (p) requestAssistantFile(p)
    else setSel(sel === r.id ? null : r.id)
  }

  return (
    <div className="asst-memory asst-reports">
      <section className="asst-sec" aria-label={tr('assistant.reports.head')}>
        <div className="asst-sec-h">
          <span className="asst-rep-h">{tr('assistant.reports.head')}<HelpTip text={tr('assistant.reports.help')} label={tr('assistant.reports.head')} /></span>
          {unread > 0 && <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => markReportsRead('all')}>{tr('assistant.reports.markAll', { count: unread })}</button>}
        </div>
        {reports.length === 0 && <div className="asst-empty">{tr('assistant.reports.empty')}</div>}
        <div className="asst-list">
          {reports.map((r) => {
            const extra = r.files.length - FILE_CHIPS_MAX
            const lv = lineViewOf(r, tr)
            return (
              <div key={r.id}>
                <div
                  className={`chat-card is-quiet is-compact asst-row asst-rep${sel === r.id ? ' is-sel' : ''}`}
                  role="button" tabIndex={0} aria-expanded={directOpenOf(r) ? undefined : sel === r.id} data-report={r.id} data-unread={r.unread ? '1' : undefined}
                  onClick={() => open(r)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return // 行里的文件按钮自己处理 Enter / 空格
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(r) } // ime-allow: 整行当按钮用，焦点不在文本输入框
                  }}
                >
                  <span className="asst-line">
                    <span className="asst-row-title">
                      {r.unread && <i className="asst-rep-dot" data-tone={OUTCOME_TONE[r.outcome]} aria-hidden="true" />}
                      {titleOf(r, tr)}
                    </span>
                    <span className="chat-card-status" data-status={OUTCOME_TONE[r.outcome]}><i aria-hidden="true" />{tr(statusKeyOf(r))}</span>
                  </span>
                  <span className={`asst-line${lv.kind === 'brief' ? ' is-top' : ''}`}>
                    {lv.kind === 'pending'
                      ? <span className="asst-row-type"><span className="asst-rep-pending">{tr('assistant.reports.briefPending')}</span></span>
                      : lv.kind === 'brief'
                        // 简报是一整句话（≤200 字）：折成最多 3 行，完整的在悬停里
                        ? <span className="asst-row-type is-brief" data-tip={lv.text}><span className="asst-rep-tag">{tr('assistant.reports.briefTag')}</span>{lv.text}</span>
                        : <span className="asst-row-type">{lv.text || tr('assistant.reports.noText')}</span>}
                    <span className="asst-row-sub">{whenOf(r.endedAt)}</span>
                  </span>
                  {(r.files.length > 0 || r.briefState === 'failed') && (
                    <span className="asst-rep-files">
                      {r.files.slice(0, FILE_CHIPS_MAX).map((f) => (
                        <button key={f.name} type="button" className="ui-chip" data-tip={f.path}
                          onClick={(e) => { e.stopPropagation(); markReportsRead([r.id]); requestAssistantFile(f.path) }}>{f.name}</button>
                      ))}
                      {extra > 0 && <span className="asst-row-sub">{tr('assistant.reports.moreFiles', { n: extra })}</span>}
                      {/* 简报没写成：原因放悬停里，给一个重试按钮；名义额度用完（cap）时重试没用，只写一句原因 */}
                      {r.briefState === 'failed' && (r.briefError === 'cap'
                        ? <span className="asst-row-sub">{tr(BRIEF_ERROR_KEY.cap)}</span>
                        : <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm asst-rep-retry" data-tip={tr(BRIEF_ERROR_KEY[r.briefError ?? 'other'], { ai: aiNameOf(r) })}
                            onClick={(e) => { e.stopPropagation(); void window.api.assistant.retryBrief(r.id) }}>{tr('assistant.reports.briefRetry')}</button>)}
                    </span>
                  )}
                </div>
                {sel === r.id && !directOpenOf(r) && (
                  <div className="chat-card asst-detail">
                    {/* 固定原因行上已经是整句了，详情里只补「原文太长被行截断」的那种（CLI 自己的报错） */}
                    {r.reason && !r.reasonCode && <div className="asst-body-text">{r.reason}</div>}
                    <div className="asst-actions">
                      <button type="button" className="ui-btn ui-btn--sm" onClick={() => requestAssistantFile(r.runPath)}>{tr('assistant.reports.runLog')}</button>
                      <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={() => { void window.api.assistant.fileReveal(r.runPath) }}>
                        <FolderOpenIcon size={14} />{tr('assistant.reports.reveal')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}
