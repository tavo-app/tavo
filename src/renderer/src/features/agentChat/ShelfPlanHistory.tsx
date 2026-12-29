// 工作栏清单页的「历史清单」：凸起里选「历史」就是这一页（2026-12-28；之前是列表底下的一行，点开再看）。没有就写一句空态。
// 只读、只取本对话模块的（主进程按 sender 的节点 / 会话归属解析 ownerKey，03b「执行清单跨文件护栏」）。
// 第一页在清单页第一次打开时取一次，之后常驻；清单换了一份 / 没了（version 变）再取——历史只在一份清单离开进行中时变，每打一个勾不重取。
// version 变时翻页回第一页（M-8，以前会把旧的前几页拼到新的一页前面）；展开的过渡放完才允许列表自己滚动
// （M-7，常显滚动条的平台上过渡中途不闪滚动条）。
import { useId, useState } from 'react'
import type { PlanHistoryPage } from '../../../../shared/agentChat'
import { useT } from '../../i18n'
import { ClockIcon } from '../../ui/Icons'
import { Notice } from '../../ui/Notice'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure.tsx'
import { DUR_MED_MS } from '../../ui/motion/durations.ts'
import { useInterval, useRequest } from '../../ui/effects.ts'
import {CommandRows,EvidenceRows,useCloudEvidence} from './CloudTestEvidence'
export function ShelfPlanHistory(props:{open:boolean;moduleId:string;sid?:string;version?:string}):JSX.Element|null{
 return <HistoryBody key={JSON.stringify([props.moduleId,props.sid])} {...props}/>
}
function HistoryBody({
  open,
  moduleId,
  sid,
  version
}: {
  open: boolean
  moduleId: string
  sid?: string
  version?: string
}): JSX.Element | null {
  const tr = useT(),
    listId = useId(),
    [was, setWas] = useState(open),
    [settled, setSettled] = useState(false),
    // before: what is already on screen while this page is out (and what a later page is appended to)
    [page, setPage] = useState({ version, offset: 0, before: [] as PlanHistoryPage['items'] })
  const { offset, before } = page
  const read = useRequest(JSON.stringify([page.version, offset]), async () => {
    const r = await window.api.agentChat.planCardHistory({ nodeId: moduleId, sessionId: sid }, offset)
    if (!r || !Array.isArray(r.items)) throw new Error('unreadable plan history')
    return { items: offset ? [...before.slice(0, offset), ...r.items] : r.items, next: r.next }
  })
  const items = read.data?.items ?? before
  const next = read.data?.next ?? null
  const state = read.loading ? 'wait' : read.error ? 'fail' : 'ok'
  // A new checklist identity starts over at page 0 (never splice the old first pages in front of the new page)
  if (page.version !== version) setPage({ version, offset: 0, before: items })
  // Each opening starts from the first page again
  if (was !== open) {
    setWas(open)
    setSettled(false)
    if (open) setPage({ version, offset: 0, before: items })
  }
  // The list may scroll only once the disclosure has finished opening (its own overflow stays hidden while it glides)
  useInterval(() => setSettled(true), open && !settled ? DUR_MED_MS : null)
  const {tests,commands}=useCloudEvidence({nodeId:moduleId,sessionId:sid})
  const orphan=version&&state==='ok'&&next===null?tests.filter(r=>r.planId!==version&&!items.some(p=>p.planId===r.planId&&p.steps?.some(s=>s.stepId===r.stepId))):[]
  const none = state === 'ok' && !items.length && !commands.length && !orphan.length
  return (
    <MotionDisclosure open={open} id={listId} className={'cs-plan-history-body' + (settled ? ' is-settled' : '')}>
      <div className="cs-history-list">
        {state === 'fail' ? (
          // 0.7.1（界面审查第 9 条）：以前借资产区的「来源回执不可用，请刷新」，这里根本没有刷新钮。现在自己的一句 + 就地「重试」
          // （15a「失败提示写什么」：一句原因 + 一个能解决问题的按钮；Notice 底中性、色只给图标）
          <Notice
            tone="error"
            className="cs-plan-history-note"
            actions={
              <button type="button" className="ui-btn ui-btn--sm" onClick={() => read.reload()}>
                {tr('dialogs.error.retry')}
              </button>
            }
          >
            {tr('chat.shelf.planHistoryFail')}
          </Notice>
        ) : (
          <>
            {items.map((p, i) => (
              <div key={p.planId??i}><div className="cs-history-row">
                <b>{p.title}</b>
                <small>
                  {tr(
                    p.status === 'completed'
                      ? 'chat.workbar.planCompleted'
                      : p.status === 'terminated'
                        ? 'chat.workbar.planStopped'
                        : 'chat.workbar.planArchived'
                  )}{' '}
                  · {p.done}/{p.total}
                </small>
              </div>
              {p.steps?.map(s=>{const runs=tests.filter(r=>r.planId===p.planId&&r.stepId===s.stepId);return runs.length?<div key={s.stepId} className="ac-cloud-archive"><b>{s.title}</b><EvidenceRows runs={runs} t={tr} owner={{nodeId:moduleId,sessionId:sid}}/></div>:null})}
              </div>
            ))}
            {state === 'wait' ? (
              <small>{tr('chat.shelf.planHistoryLoading')}</small>
            ) : (
              next !== null && (
                <button
                  type="button"
                  className="ui-btn ui-btn--sm ui-btn--ghost"
                  onClick={() => setPage({ version, offset: next, before: items })}
                >
                  {tr('chat.assetShelf.more')}
                </button>
              )
            )}
          </>
        )}
        {none && (
          <div className="cs-empty">
            <ClockIcon size={20} />
            <p>{tr('chat.shelf.planHistoryEmpty')}</p>
          </div>
        )}
        {orphan.length>0&&<div><b>{tr('cloud.evidence.unlinked')}</b><EvidenceRows runs={orphan} t={tr} owner={{nodeId:moduleId,sessionId:sid}}/></div>}
        {commands.length>0&&<CommandRows commands={commands} t={tr}/>}
      </div>
    </MotionDisclosure>
  )
}
