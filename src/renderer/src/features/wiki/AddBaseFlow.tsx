// 「添加知识库」：一步一个问题，每步只有一个主操作（spec §4.7）。就地展开在列表里，不开弹窗 ——
// 抽屉的「点外面收起」只认 .wk-shell 之内，就地展开天然在里面，不用再给它开豁免。
//   1 选类型：本地新建 / 连接 Obsidian 库
//   2 名字（按文件夹名预填）+ 权限（Obsidian 默认只读、新本地库默认可改）；Obsidian 多一句 .eas-index/ 的说明
//   3 加上之后立刻免费重建骨架，再报价；AI 补全要人点「开始补全」才跑
// 还没有默认本地库时，「本地新建」走原来的建库入口（wiki:init，会铺好目录骨架），不另起一套。
import { useRef, useState } from 'react'
import type { WikiBasePerm, WikiBaseKind } from '../../../../shared/wikiBases.ts'
import { useT } from '../../i18n.ts'
import { CubeIcon, FolderPlusIcon } from '../../ui/Icons'
import { isCommitEnter } from '../../ui/imeEnter'
import { folderName, localNameReason, reasonKey } from './wikiBasesModel.ts'
import { IndexQuote } from './IndexQuote'
import { PermSegment } from './WikiBaseMenu'
import './wikiBases.css'

type Step = 'type' | 'details' | 'quote'

export function AddBaseFlow({ hasLocal, onAdded, onClose }: {
  /** 已经有默认本地库了：「本地新建」= 再加一个本地库（addBase）；没有 = 走原来的建库（wiki:init） */
  hasLocal: boolean
  /** 连接表变了（列表要重读、抽屉要刷新） */
  onAdded(): void
  onClose(): void
}): JSX.Element {
  const tr = useT()
  const [step, setStep] = useState<Step>('type')
  const [kind, setKind] = useState<WikiBaseKind>('obsidian')
  const [path, setPath] = useState('')
  const [name, setName] = useState('')
  const [perm, setPerm] = useState<WikiBasePerm>('read')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [newId, setNewId] = useState<string | null>(null)
  // 同一拍里两次回车看到的 busy 都还是 false（闭包），再加一道 ref 闸
  const submitting = useRef(false)

  const chooseLocal = async (): Promise<void> => {
    setErr(null)
    setBusy(true)
    try {
      const p = await window.api.wiki.pickPath()
      if (!p) return
      if (!hasLocal) {
        const r = await window.api.wiki.init(p)
        if (!r.ok) { setErr(tr('wikiBases.addFlow.initFailed', { error: r.error ?? '' })); return }
        const list = await window.api.wiki.bases()
        const b = list.find((x) => x.kind === 'local')
        onAdded()
        if (!b) { onClose(); return }
        setNewId(b.id)
        setStep('quote')
        return
      }
      setKind('local'); setPath(p); setName(folderName(p)); setPerm('write'); setStep('details')
    } finally {
      setBusy(false)
    }
  }
  const chooseObsidian = async (): Promise<void> => {
    setErr(null)
    setBusy(true)
    try {
      const p = await window.api.wiki.pickObsidian()
      if (!p) return
      setKind('obsidian'); setPath(p); setName(folderName(p)); setPerm('read'); setStep('details')
    } finally {
      setBusy(false)
    }
  }
  const submit = async (): Promise<void> => {
    if (busy || submitting.current) return // 回车与点按钮叠在一起、或连按两次回车：只提交一次
    const bad = localNameReason(name)
    if (bad) { setErr(tr(reasonKey(bad))); return }
    submitting.current = true
    setBusy(true)
    try {
      const r = await window.api.wiki.addBase({ kind, path, name, perm })
      if (!r.ok) { setErr(tr(reasonKey(r.reason))); return }
      onAdded()
      setNewId(r.base.id)
      setStep('quote')
    } catch {
      setErr(tr('wikiBases.reason.other'))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return (
    <div className="wkb-add-flow" data-step={step}>
      <div className="wkb-add-title">{tr('wikiBases.addFlow.title')}</div>
      {step === 'type' && (
        <>
          <div className="wkb-choice">
            <button type="button" className="wkb-choice-btn" data-kind="local" disabled={busy} onClick={() => void chooseLocal()}>
              <FolderPlusIcon size={14} />{tr('wikiBases.addFlow.local')}
            </button>
            <button type="button" className="wkb-choice-btn" data-kind="obsidian" disabled={busy} onClick={() => void chooseObsidian()}>
              <CubeIcon size={14} />{tr('wikiBases.addFlow.obsidian')}
            </button>
          </div>
          {busy && <div className="wkb-dim">{tr('wikiBases.addFlow.picking')}</div>}
          {err && <div className="wkb-field-err">{err}</div>}
          <div className="wkb-btns">
            <button type="button" className="wkb-btn ui-btn ui-btn--sm" onClick={onClose}>{tr('wikiBases.addFlow.cancel')}</button>
          </div>
        </>
      )}
      {step === 'details' && (
        <>
          <input
            className="wkb-input wkb-add-name ui-input" value={name} autoFocus spellCheck={false}
            placeholder={tr('wikiBases.edit.namePh')} aria-label={tr('wikiBases.edit.namePh')}
            onChange={(e) => { setName(e.target.value); setErr(null) }}
            onKeyDown={(e) => { if (isCommitEnter(e)) void submit() }}
          />
          <PermSegment value={perm} onChange={setPerm} className="wkb-add-perm" />
          {kind === 'obsidian' && <div className="wkb-dim wkb-eas-index">{tr('wikiBases.addFlow.easIndex')}</div>}
          {err && <div className="wkb-field-err">{err}</div>}
          <div className="wkb-btns">
            <button type="button" className="wkb-btn is-primary wkb-add-submit ui-btn ui-btn--sm ui-btn--primary" disabled={busy} onClick={() => void submit()}>
              {tr(kind === 'obsidian' ? 'wikiBases.addFlow.connect' : 'wikiBases.addFlow.create')}
            </button>
            <button type="button" className="wkb-btn ui-btn ui-btn--sm" disabled={busy} onClick={() => { setErr(null); setStep('type') }}>{tr('wikiBases.addFlow.back')}</button>
          </div>
        </>
      )}
      {step === 'quote' && newId && (
        <IndexQuote baseId={newId} rebuildFirst onStarted={() => { onAdded(); onClose() }} onClose={() => { onAdded(); onClose() }} />
      )}
    </div>
  )
}
