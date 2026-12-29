import { useId, useState, useSyncExternalStore } from 'react'
import { SettingFold } from './SettingFold'
import { CARD_SIZES, type CardSize } from '../../../../shared/cardSize.ts'
import { applyCardSize, currentCardSize, subscribeCardSize } from '../../cardSizeDom'
import { useT } from '../../i18n.ts'
import { HelpTip } from '../../ui/HelpTip'
import { OptionTiles, type OptionTile } from '../../ui/OptionTiles'
import appIcon from '../../../../../build/icon.png'
import { PRODUCT_NAME } from '../../../../shared/brand.ts'

function CardSizePreview(): JSX.Element {
  const t = useT()
  const opt = (n: 1 | 2, on: boolean): JSX.Element => (
    <button type="button" className="cc2-opt" role="radio" aria-checked={on} tabIndex={-1}>
      <span className="cc2-ind" />
      <span className="cc2-opt-label">{t(`settings.cardSize.previewOpt${n}` as const)}</span>
      <span className="cc2-opt-desc">{t(`settings.cardSize.previewOpt${n}Desc` as const)}</span>
      <span className="cc2-opt-meta">{n === 1 && <span className="cc2-rec">{t('chat.cc.recommended')}</span>}<span className="cc2-kbd">{n}</span></span>
    </button>
  )
  return (
    <div className="cset-card-preview-wrap">
      {/* React 18 的 JSX 类型里没有 inert：传空串就是「这个子树不可交互 / 不进 tab 序」 */}
      <div className="cset-card-preview" aria-hidden="true" {...{ inert: '' }}>
        <div className="cc2" data-kind="choose" data-state="pending">
          <div className="cc2-head">
            <div>
              <div className="cc2-eyebrow"><i />{t('chat.cc.eyebrow.choose')}</div>
              <h4 className="cc2-title">{t('settings.cardSize.previewTitle')}</h4>
              <p className="cc2-sub plain">{t('settings.cardSize.previewSub')}</p>
            </div>
            <div className="cc2-brand">
              <div className="cc2-logo is-image"><img src={appIcon} alt="" draggable={false} /></div>
              <div className="cc2-brand-name">{PRODUCT_NAME}</div>
            </div>
          </div>
          {/* settings-contract-allow: 这是征询卡的实时预览，照搬对话里那张卡的结构，不是设置控件（征询卡不走选项瓷片，15e） */}
          <div className="cc2-opts" role="radiogroup" aria-label={t('chat.cc.options')}>
            {opt(1, true)}
            {opt(2, false)}
          </div>
          <div className="cc2-actions">
            <button type="button" className="cc2-btn ghost" tabIndex={-1}>{t('chat.cc.cancel')}</button>
            <span className="cc2-grow" />
            <button type="button" className="cc2-btn pri" tabIndex={-1}>{t('chat.cc.submit')}</button>
          </div>
        </div>
      </div>
    </div>
  )
}

export function CardSizePicker(): JSX.Element {
  const t = useT()
  const headId = useId()
  const size = useSyncExternalStore(subscribeCardSize, currentCardSize)
  const [preview, setPreview] = useState(false)
  const options: OptionTile[] = CARD_SIZES.map((k: CardSize) => ({
    value: k,
    label: t(`settings.cardSize.${k}` as const),
    preview: (
      <span className="cset-size-sample">
        <span className="cset-size-cap">{t(`settings.cardSize.${k}Desc` as const)}</span>
      </span>
    )
  }))
  return (
    <>
      <div className="cset-sizes-head" style={{ marginTop: 14 }}>
        {/* id 只挂在名字文字上，不挂在整个标题上：组名取这段文字，不把「?」按钮的名字（「关于 X 的说明」）也念进去 */}
        <span className="cset-rowname"><span id={headId}>{t('settings.cardSize')}</span><HelpTip text={t('settings.cardSize.hint')} label={t('settings.cardSize')} /></span>
      </div>
      <OptionTiles
        variant="preview"
        activation="manual"
        options={options}
        value={size}
        onChange={(v) => { applyCardSize(v as CardSize); setPreview(true) }}
        ariaLabelledBy={headId}
        className="cset-sizes"
        hook={{ 'data-card-sizes': '' }}
      />
      <SettingFold label={t('settings.cardSize.previewFold')} help={t('settings.cardSize.preview')} open={preview} onToggle={setPreview} hook="card-preview" bare>
        <CardSizePreview />
      </SettingFold>
    </>
  )
}
