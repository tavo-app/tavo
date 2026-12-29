import { useId, useSyncExternalStore } from 'react'
import { CHAT_SCALE, CHAT_TIERS, type ChatTier } from '../../../../shared/chatSize.ts'
import { effectiveChatTier, subscribeChatTier } from '../../chatSizeDom'
import { useT } from '../../i18n.ts'
import { HelpTip } from '../../ui/HelpTip'
import { OptionTiles, type OptionTile } from '../../ui/OptionTiles'

/**
 * 设置·外观里的「对话字号」：小 / 中 / 大三张选项瓷片（预览形态，契约 15e），每张的预览区里直接画这一档的**一整套**字号
 * （正文 / 代码 / 小字），选之前就能看到三套体系各是什么样。
 *
 * `saved` = 用户手动选的档；null = 没选过，这时选中的是「按显示器宽度给的起点」，旁边没有「恢复默认」。
 * 预览用的基准是「中」档的字号（15 / 12.5 / 11，与 agentChat.css 里回复正文、代码、小字的值一致）× 各档倍率。
 * 键盘：标准单选组，整组一个 Tab 位，方向键只挪焦点、空格 / 回车选中（以前是每张都能 Tab 的切换按钮组）。
 */
export function ChatSizePicker({
  saved,
  onPick,
  onReset
}: {
  saved: ChatTier | null
  onPick: (tier: ChatTier) => void
  onReset: () => void
}): JSX.Element {
  const t = useT()
  const headId = useId()
  // 没手动选过时，选中的是「按显示器宽度给的起点」，它会在设置开着的时候变（窗口被拖到另一块屏）：订阅，别只在渲染时算一次
  const effective = useSyncExternalStore(subscribeChatTier, () => effectiveChatTier(saved))
  const options: OptionTile[] = CHAT_TIERS.map((tier) => {
    const k = CHAT_SCALE[tier]
    return {
      value: tier,
      label: t(`settings.chatSize.${tier}` as const),
      // 预览字号是行内样式（15 / 12.5 / 11 × 各档倍率），不走 --ac-fs：三张卡要同时各显示各的，不能跟着当前档变
      preview: (
        <span className="cset-size-sample">
          <span className="cset-size-body" style={{ fontSize: 15 * k }}>{t('settings.chatSize.sampleBody')}</span>
          <span className="cset-size-code" style={{ fontSize: 12.5 * k }}>npm run build</span>
          <span className="cset-size-cap" style={{ fontSize: 11 * k }}>{t('settings.chatSize.sampleCap')}</span>
        </span>
      )
    }
  })
  return (
    <>
      <div className="cset-sizes-head">
        {/* id 只挂在名字文字上，不挂在整个标题上：组名取这段文字，不把「?」按钮的名字（「关于 X 的说明」）也念进去 */}
        <span className="cset-rowname"><span id={headId}>{t('settings.chatSize')}</span><HelpTip text={t('settings.chatSize.hint')} label={t('settings.chatSize')} /></span>
        {saved && (
          <button type="button" className="cset-btn ui-btn" onClick={onReset}>
            {t('settings.chatSize.reset')}
          </button>
        )}
      </div>
      <OptionTiles
        variant="preview"
        activation="manual"
        options={options}
        value={effective}
        onChange={(v) => onPick(v as ChatTier)}
        ariaLabelledBy={headId}
        className="cset-sizes"
        hook={{ 'data-chat-sizes': '' }}
      />
    </>
  )
}
