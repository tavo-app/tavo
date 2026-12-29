// 归档计划审批面板。agent 通过 MCP 提交计划后弹出，**它在等这里的结果**。
//
// 这是第 2 期的安全核心。失败模式不是「分类不准」，是「我那个文件去哪了」——
// 发生一次，用户就再也不敢往收件箱里放东西，功能等于死了。
// 所以：先出计划、逐条可剔除、执行前落 git 快照、事后能整体回滚。
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../../store'
import { CheckIcon, CloseIcon } from '../../ui/Icons'
import { useT } from '../../i18n.ts'
// 样式必须跟着面板自己走：面板 App 级常驻，wiki.css 只随懒加载的 WikiView 进包（见 archivePlan.css 文件头）
import './archivePlan.css'
import { PopExit } from '../../ui/PopExit'

const MATERIAL_DIR = '素材/<年月>/' // i18n-allow: 磁盘上的真实目录名

export function ArchivePlanPanel(): JSX.Element | null {
  const tr = useT()
  const pending = useStore((s) => s.pendingArchive)
  // 快照在提交计划那一步就打了（store/archivePlan.ts），这里只显示结果
  const snap = useStore((s) => s.archiveSnap)
  const resolve = useStore((s) => s.resolveArchivePlan)
  const [drop, setDrop] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)

  // 新计划进来时把上一份的剔除状态清掉。busy 也要清：面板 App 级常驻不卸载，
  // 上一份点完「确认 / 全部取消」留下的 busy=true 会让下一份计划两个按钮都灰着，agent 永远等不到审批（2026-10-14 真机验收发现）
  const [seen, setSeen] = useState(pending)
  if (seen !== pending) {
    setSeen(pending)
    setDrop(new Set())
    setBusy(false)
  }

  if (!pending) return null

  const kept = pending.items.filter((x) => !drop.has(x.name))
  const toggle = (n: string): void =>
    setDrop((d) => {
      const next = new Set(d)
      if (next.has(n)) next.delete(n)
      else next.add(n)
      return next
    })

  return createPortal(
    <PopExit><div className="ap-mask">
      <div className="ap-panel">
        <div className="ap-head">
          <b>{tr('wikiUi.plan.title')}</b>
          <span>
            {tr('wikiUi.plan.headBefore', { n: pending.items.length })}
            <b>{tr('wikiUi.plan.headBold')}</b>
          </span>
          {!!pending.base && <span className="ap-base">{tr('wikiUi.plan.base', { name: pending.base })}</span>}
        </div>

        {snap && (
          <div className={`ap-snap${snap.ok ? ' ok' : ' warn'}`}>
            {snap.ok ? <CheckIcon size={12} /> : null}
            {snap.ok ? tr('wikiUi.plan.snapOk') : snap.error ?? tr('wikiUi.plan.snapFail')}
            {!snap.ok && <em>{tr('wikiUi.plan.snapWarn')}</em>}
          </div>
        )}

        <div className="ap-list">
          {pending.items.map((it) => {
            const off = drop.has(it.name)
            return (
              <div key={it.name} className={`ap-row${off ? ' off' : ''}`}>
                <button className="ap-x ui-btn ui-btn--icon ui-btn--sm" onClick={() => toggle(it.name)} data-tip={off ? tr('wikiUi.plan.restore') : tr('wikiUi.plan.skip')}>
                  {off ? <CheckIcon size={12} /> : <CloseIcon size={12} />}
                </button>
                <div className="ap-body">
                  <div className="ap-name">
                    {it.name}
                    {!!it.rename && it.rename !== it.name && <em>→ {it.rename}</em>}
                  </div>
                  {!!it.note && <div className="ap-note">{tr('wikiUi.plan.noteAs', { note: it.note })}</div>}
                  {!!it.reason && <div className="ap-reason">{it.reason}</div>}
                </div>
              </div>
            )
          })}
        </div>

        <div className="ap-tip">
          {tr('wikiUi.plan.tipA')}
          <b>{tr('wikiUi.plan.tipMove')}</b>
          {tr('wikiUi.plan.tipB')}
          <code>{MATERIAL_DIR}</code>
          {tr('wikiUi.plan.tipC')}
        </div>

        <div className="ap-foot">
          <button
            className="ap-ghost ui-btn"
            disabled={busy}
            onClick={() => {
              setBusy(true)
              resolve(null)
            }}
          >
            {tr('wikiUi.plan.cancelAll')}
          </button>
          <span className="ap-spacer" />
          <span className="ap-count">
            {tr('wikiUi.plan.count', { k: kept.length, n: pending.items.length })}
          </span>
          <button
            className="ap-primary ui-btn ui-btn--primary"
            disabled={busy || !kept.length}
            onClick={() => {
              setBusy(true)
              resolve(kept)
            }}
          >
            {tr('wikiUi.plan.confirm', { k: kept.length })}
          </button>
        </div>
      </div>
    </div></PopExit>,
    document.body
  )
}
