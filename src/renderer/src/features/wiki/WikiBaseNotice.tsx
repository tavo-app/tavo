// 标签条下面的提示卡：和 AI 对话卡片同一套材质（渐变发丝线 + 状态胶囊 + 胶囊按钮，状态色只染发丝线和点，见 15 号图纸「对话卡片材质」与 CSS .wkb-notice）。
// 同一时刻最多一张：动作失败的提示 > 报价 > 库自己的异常（过期 / 没索引 / 补全出错…）；成功不说话，没异常就没有卡。
import { useT } from '../../i18n.ts'
import { IndexQuote } from './IndexQuote'
import { noticeCard } from './wikiBasesModel.ts'
import type { BaseController } from './useBaseController.ts'
import './wikiBases.css'

function Card({ tone, hollow, pill, children, kind }: { tone: 'caution' | 'danger' | null; hollow?: boolean; pill: string; children: React.ReactNode; kind: string }): JSX.Element {
  return (
    <div className="wkb-notice" data-tone={tone ?? undefined} data-kind={kind} role="status">
      <span className="wkb-pill ui-chip ui-chip--status"><i className={hollow ? 'is-hollow' : undefined} />{pill}</span>
      {children}
    </div>
  )
}

export function WikiBaseNotice({ c }: { c: BaseController }): JSX.Element | null {
  const tr = useT()
  if (c.note) {
    return (
      <Card tone="danger" pill={tr('wikiBases.card.notice')} kind="note">
        <div className="wkb-notice-row">
          <span className="wkb-notice-txt">{tr(c.note.msg.key, c.note.msg.params)}</span>
          {c.note.sticky && <button type="button" className="wkb-cbtn" data-act="dismiss" onClick={() => c.setNote(null)}>{tr('wikiBases.card.gotIt')}</button>}
        </div>
      </Card>
    )
  }
  if (c.quote) {
    return (
      <div className="wkb-notice" data-kind="quote">
        <IndexQuote baseId={c.base.id} rebuildFirst={false} onStarted={() => { c.setQuote(false); void c.refreshStatus() }} onClose={() => c.setQuote(false)} />
      </div>
    )
  }
  const v = noticeCard(c.base, c.live)
  if (!v) return null
  const a = v.action
  const run = (): void => { if (!a) return; if (a.kind === 'rebuild') c.rebuild(); else if (a.kind === 'quote') c.setQuote(true) }
  const disabled = !a || c.busy || (a.kind === 'rebuild' ? !c.can.rebuild : a.kind === 'quote' ? !c.can.fill : false)
  return (
    <Card tone={v.tone} hollow={v.hollow} pill={tr(v.pill.key, v.pill.params)} kind="state">
      <div className="wkb-notice-row">
        <span className="wkb-notice-txt">{tr(v.text.key, v.text.params)}</span>
        {a && <button type="button" className={`wkb-cbtn${a.primary ? ' is-primary' : ''}`} data-act={a.kind === 'rebuild' ? 'rebuild' : 'retry'} disabled={disabled} onClick={run}>{tr(a.label)}</button>}
      </div>
    </Card>
  )
}
