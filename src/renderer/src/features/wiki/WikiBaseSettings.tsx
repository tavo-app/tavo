// 标签条右端齿轮点开的设置弹窗：一个知识库的全部管理动作都收在这里，按「访问 / 索引 / 位置」三组摆，
// 每一行都是「左边标签、右边一个控件」。标签条常驻处一概不露权限、路径、开关（用户规则 2026-10-13 信息精简 + 2026-10-15 标签页设计稿）。
// 动作来自 useBaseController（一次 IPC 一个动作）；本组件只负责摆。
import { useState } from 'react'
import { capLabel, harnessLabel, howText, levelLabel } from '../../../../shared/roleBinding.ts'
import { useT } from '../../i18n.ts'
import { ChevronDownIcon, CloseIcon, CopyIcon } from '../../ui/Icons'
import { PermSegment } from './WikiBaseMenu'
import { localNameReason, reasonKey, strengthView } from './wikiBasesModel.ts'
import type { BaseController } from './useBaseController.ts'
import './wikiBases.css'

export function WikiBaseSettings({ c, onClose }: { c: BaseController; onClose(): void }): JSX.Element {
  const tr = useT()
  const { base, can, busy, rs, stop } = c
  const [editing, setEditing] = useState(false)
  const [fold, setFold] = useState(false)
  const [copied, setCopied] = useState(false)
  const ro = base.perm === 'read'
  const sv = ro ? strengthView(base) : null
  const idxText = c.rebuilt
    ? tr('wikiBases.d.rebuildValue', { notes: c.rebuilt.notes, folders: c.rebuilt.folders, skipped: c.rebuilt.skipped })
    : rs.parts.map((p) => tr(p.key, p.params)).join(' · ')

  // 「索引」行右端的动作：补全在跑 = 暂停 / 取消；还没索引 = 建立；出过错 = 重试 / 重建；暂停 = 继续 / 取消；其余 = 更新
  let idxActs: JSX.Element
  if (c.running) {
    idxActs = <><button type="button" className="wkb-btn ui-btn ui-btn--sm" data-act="pause" onClick={c.pause}>{tr('wikiBases.act.pause')}</button><button type="button" className="wkb-btn ui-btn ui-btn--sm" data-act="cancel" onClick={c.cancel}>{tr('wikiBases.act.cancel')}</button></>
  } else if (!base.hasIndex || base.indexState === 'none') {
    idxActs = <button type="button" className="wkb-btn is-primary ui-btn ui-btn--sm ui-btn--primary" data-act="rebuild" disabled={!can.rebuild || busy} onClick={c.rebuild}>{tr('wikiBases.card.build')}</button>
  } else if (stop) {
    idxActs = stop.action === 'rebuild'
      ? <button type="button" className="wkb-btn ui-btn ui-btn--sm" data-act="rebuild" disabled={!can.rebuild || busy} onClick={c.rebuild}>{tr('wikiBases.act.rebuild')}</button>
      : <button type="button" className="wkb-btn ui-btn ui-btn--sm" data-act="retry" disabled={!can.fill} onClick={() => { c.setQuote(true); onClose() }}>{tr('wikiBases.act.retry')}</button>
  } else if (c.s.state === 'paused') {
    idxActs = <><button type="button" className="wkb-btn ui-btn ui-btn--sm" data-act="resume" disabled={!can.fill} onClick={() => { c.setQuote(true); onClose() }}>{tr('wikiBases.card.resume')}</button><button type="button" className="wkb-btn ui-btn ui-btn--sm" data-act="cancel" onClick={c.cancel}>{tr('wikiBases.act.cancel')}</button></>
  } else {
    idxActs = <button type="button" className="wkb-btn ui-btn ui-btn--sm" data-act="rebuild" disabled={!can.rebuild || busy} onClick={c.rebuild}>{tr('wikiBases.act.rebuild')}</button>
  }
  const pct = c.running && c.s.total > 0 ? Math.round((c.s.done / c.s.total) * 100) : null
  const idxTone = rs.alert === 'bad' ? ' is-bad' : rs.alert === 'warn' ? ' is-warn' : ''

  const copy = (): void => {
    void window.api.clipboard.writeText(base.path)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1200)
  }

  return (
    <div className="wkb-set" data-base-id={base.id}>
      <div className="wkb-set-hd">
        {editing
          ? <span className="wkb-set-nm is-static">{base.name}</span>
          : <button type="button" className="wkb-set-nm" data-act="rename" data-tip={tr('wikiBases.pop.rename')} onClick={() => setEditing(true)}>{base.name}</button>}
        <span className="wkb-set-kind">{tr(base.kind === 'obsidian' ? 'wikiBases.kind.obsidian' : 'wikiBases.kind.local')}</span>
        <button type="button" className="wkb-icon-btn ui-btn ui-btn--icon ui-btn--sm" aria-label={tr('wikiBases.pop.close')} onClick={onClose}><CloseIcon size={12} /></button>
      </div>
      {editing && <EditForm c={c} onDone={() => setEditing(false)} />}

      <div className="wkb-set-t">{tr('wikiBases.pop.access')}</div>
      <div className="wkb-grp">
        <div className="wkb-prow">
          <span className="wkb-lab">{tr('wikiBases.perm.aria')}</span>
          <PermSegment value={base.perm} disabled={busy} onChange={c.setPerm} />
        </div>
        {c.confirmRo !== null && <div className="wkb-perm-confirm" role="alert">{tr('wikiBases.perm.roConfirm')}</div>}
        {ro && (
          <div className="wkb-prow wkb-strict-row">
            <span className="wkb-lab" data-tip={tr('wikiBases.d.strictTip')}>{tr('wikiBases.d.strict')}</span>
            <button
              type="button" role="switch" aria-checked={base.strict} aria-label={tr('wikiBases.d.strict')}
              className={`wkb-switch${base.strict ? ' on' : ''}`} disabled={busy} onClick={() => c.setStrict(!base.strict)}
            ><i /></button>
          </div>
        )}
        {ro && base.strict && sv && (
          <div className="wkb-prow-note">
            {sv.demoted.length
              ? tr('wikiBases.d.strictOn', { names: sv.demoted.map((h) => harnessLabel(h)).join(' / ') })
              : tr('wikiBases.d.strictNone')}
          </div>
        )}
        {sv && (
          <>
            <button type="button" className="wkb-fold" aria-expanded={fold} data-act="strength" onClick={() => setFold((v) => !v)}>
              <span>{tr('wikiBases.pop.strength')}</span><ChevronDownIcon size={12} className={`wkb-chev${fold ? ' open' : ''}`} />
            </button>
            {fold && (
              <div className="wkb-strength">
                <ul aria-label={capLabel('paths')}>
                  {sv.lines.map((l, i) => (
                    <li key={`${l.harness}-${i}`} data-harness={l.harness} data-level={l.level}>
                      <b>{harnessLabel(l.harness)}</b>
                      <span className={`wkb-lv wkb-lv-${l.level}`}>{levelLabel(l.level)}</span>
                      <span className="wkb-how">{howText(l.line)}</span>
                    </li>
                  ))}
                </ul>
                <span className="wkb-dim">{tr('wikiBases.d.strengthNote')}</span>
              </div>
            )}
          </>
        )}
      </div>

      <div className="wkb-set-t">{tr('wikiBases.pop.index')}</div>
      <div className="wkb-grp">
        <div className="wkb-prow">
          <span className={`wkb-lab wkb-idx-txt${idxTone}`}>{idxText}</span>
          <span className="wkb-acts">{idxActs}</span>
        </div>
        {pct !== null && <div className="wkb-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%` }} /></div>}
        {can.fill && !c.running && (
          <div className="wkb-prow">
            <span className="wkb-lab">{tr('wikiBases.pop.aiSummary')}</span>
            <span className="wkb-acts"><button type="button" className="wkb-btn ui-btn ui-btn--sm" data-act="fill" disabled={busy} onClick={() => { c.setQuote(true); onClose() }}>{tr('wikiBases.pop.fill')}</button></span>
          </div>
        )}
        {c.s.usage.inputTokens + c.s.usage.outputTokens > 0 && (
          <div className="wkb-prow-note">{tr('wikiBases.d.usage')} · {tr('wikiBases.d.usageValue', { i: c.s.usage.inputTokens, o: c.s.usage.outputTokens })}</div>
        )}
      </div>

      <div className="wkb-set-t">{tr('wikiBases.pop.place')}</div>
      <div className="wkb-grp">
        <div className="wkb-prow">
          <span className="wkb-path" title={base.path}>{base.path}</span>
          <button type="button" className="wkb-icon-btn ui-btn ui-btn--icon ui-btn--sm" data-act="copy" data-tip={tr(copied ? 'wikiBases.pop.copied' : 'wikiBases.pop.copy')} aria-label={tr('wikiBases.pop.copy')} onClick={copy}><CopyIcon size={12} /></button>
        </div>
        <div className="wkb-prow">
          <span className="wkb-lab">{tr('wikiBases.pop.openWith')}</span>
          <span className="wkb-acts">
            <button type="button" className="wkb-btn ui-btn ui-btn--sm" data-act="openObsidian" disabled={!can.openObsidian || busy} onClick={c.openObsidian}>{tr('wikiBases.pop.obsidian')}</button>
            <button type="button" className="wkb-btn ui-btn ui-btn--sm" data-act="reveal" disabled={!can.reveal} onClick={() => void window.api.fs.showInFolder(base.path)}>{tr('wikiBases.pop.finder')}</button>
          </span>
        </div>
      </div>

      <div className="wkb-set-ft">
        <button
          type="button" className="wkb-danger" data-act="remove" data-confirm={c.confirmRemove !== null || undefined} disabled={busy}
          onClick={() => { if (c.remove()) onClose() }}
        >{tr(c.confirmRemove !== null ? 'wikiBases.act.removeConfirm' : 'wikiBases.act.remove')}</button>
      </div>
    </div>
  )
}

/** 点弹窗标题就地改名 / 改简介 */
function EditForm({ c, onDone }: { c: BaseController; onDone(): void }): JSX.Element {
  const tr = useT()
  const [name, setName] = useState(c.base.name)
  const [desc, setDesc] = useState(c.base.description)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async (): Promise<void> => {
    const bad = localNameReason(name)
    if (bad) { setErr(tr(reasonKey(bad))); return }
    setBusy(true)
    const r = await c.rename(name, desc)
    setBusy(false)
    if (!r.ok) { setErr(tr(reasonKey(r.reason))); return }
    onDone()
  }
  return (
    <div className="wkb-edit">
      <input className="wkb-input ui-input" value={name} autoFocus placeholder={tr('wikiBases.edit.namePh')} aria-label={tr('wikiBases.edit.namePh')} onChange={(e) => { setName(e.target.value); setErr(null) }} spellCheck={false} />
      <input className="wkb-input ui-input" value={desc} placeholder={tr('wikiBases.edit.descPh')} aria-label={tr('wikiBases.d.description')} onChange={(e) => setDesc(e.target.value)} spellCheck={false} />
      {err && <div className="wkb-field-err">{err}</div>}
      <div className="wkb-btns">
        <button type="button" className="wkb-btn is-primary ui-btn ui-btn--sm ui-btn--primary" disabled={busy} onClick={() => void save()}>{tr('wikiBases.edit.save')}</button>
        <button type="button" className="wkb-btn ui-btn ui-btn--sm" onClick={onDone}>{tr('wikiBases.edit.cancel')}</button>
      </div>
    </div>
  )
}
