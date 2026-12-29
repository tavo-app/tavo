import { useT } from '../../i18n.ts'
// 编辑一个技能的 name / description（frontmatter 两个字段，正文不动）。
//
// 壳子（backdrop、createPortal、Esc 关闭、GUARD_MS、EXIT_MS、打开走弹层动效契约、关闭走自己的过渡）
// **照抄 FileLightbox.tsx**——同一个目录的两个弹窗，进退场不该长两套。
// 跟 FileLightbox 不一样的地方：这是个小表单，用户随时可以直接关掉，不用「改了没保存」
// 那套 dirty 确认（FileLightbox 的 close() 里有 window.confirm，这里没有，是故意的）。
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon } from '../../ui/Icons'
import { PopExit } from '../../ui/PopExit'

/** 退场动效时长，要跟 canvas.css 里 .skm 的 transition 对上 */
const EXIT_MS = 200
/** 刚弹出来的这段时间里，点遮罩不关闭。理由同 FileLightbox 的 GUARD_MS。 */
const GUARD_MS = 350

export function SkillMetaEditModal({
  path,
  initialName,
  initialDescription,
  onClose,
  onSaved
}: {
  path: string
  initialName: string
  initialDescription: string
  onClose: () => void
  /** 保存成功后回调，让调用方原地更新它自己手上的技能列表，不用整页重拉 */
  onSaved: (name: string, description: string) => void
}): JSX.Element {
  const tr = useT()
  const [open, setOpen] = useState(true)
  const closingRef = useRef(false)
  const bornRef = useRef(0)
  if (!bornRef.current) bornRef.current = performance.now()

  const [name, setName] = useState(initialName)
  const [description, setDescription] = useState(initialDescription)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const close = useCallback((): void => {
    if (closingRef.current) return
    closingRef.current = true
    setOpen(false)
    window.setTimeout(onClose, EXIT_MS)
  }, [onClose])

  useEffect(() => {
    const h = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      close()
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [close])

  // 遮罩点击专用：进场保护期内忽略（理由同 FileLightbox 的 closeFromMask）
  const closeFromMask = (): void => {
    if (performance.now() - bornRef.current < GUARD_MS) return
    close()
  }

  const trimmedName = name.trim()
  const canSave = !!trimmedName && !saving

  const save = (): void => {
    if (!canSave) return
    setSaving(true)
    setError(null)
    window.api.skillLibrary
      .updateMeta(path, { name, description })
      .then((r) => {
        if (r.ok) {
          onSaved(trimmedName, description.trim())
          close()
          return
        }
        setSaving(false)
        setError(r.error ?? tr('viewer.common.unknownError'))
      })
      .catch(() => {
        setSaving(false)
        setError(tr('viewer.common.unknownError'))
      })
  }

  return createPortal(
    // data-rp-portal：原因同 FileLightbox.tsx 的同一处注释——这个弹窗也会从技能库抽屉里打开，
    // 没有这个标记的话，点表单里任何地方（包括保存/取消）都会被判定成「点抽屉外面」，
    // 把整个抽屉带着关掉（ui/rightPanelRegion.ts）。
    <PopExit><div className={`skm-overlay${open ? ' open' : ''}`} data-rp-portal="" onMouseDown={closeFromMask}>
      <div
        className="skm"
        role="dialog"
        aria-modal="true"
        // 面板内部的点击不该关掉弹窗（选中文字时鼠标常会松在遮罩上）
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="skm-head">
          <span className="skm-title">{tr('scenarioPacks.editSkillTitle')}</span>
          <button className="skm-x" data-tip={tr('canvas.lightbox.close')} onClick={close}>
            <CloseIcon size={14} />
          </button>
        </div>
        <div className="skm-body">
          <input
            className="ui-input"
            autoFocus
            aria-label={tr('scenarioPacks.editSkillNameLabel')}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <textarea
            className="ui-input"
            rows={4}
            aria-label={tr('scenarioPacks.editSkillDescLabel')}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <div className="ui-input-msg">{tr('scenarioPacks.editSkillHint')}</div>
          {!!error && (
            <div className="ui-input-msg ui-input-msg--error" role="alert">
              {error}
            </div>
          )}
          <div className="skm-actions">
            <button type="button" className="ui-btn ui-btn--sm" disabled={saving} onClick={close}>
              {tr('scenarioPacks.cancel')}
            </button>
            <button
              type="button"
              className="ui-btn ui-btn--sm ui-btn--primary"
              disabled={!canSave}
              onClick={save}
            >
              {saving ? tr('scenarioPacks.editSkillSaving') : tr('scenarioPacks.save')}
            </button>
          </div>
        </div>
      </div>
    </div></PopExit>,
    document.body
  )
}
