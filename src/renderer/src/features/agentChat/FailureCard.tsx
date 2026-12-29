// 这一轮失败了 —— 对话流里的失败卡片（2026-10-07）。
//
// 用户现象：AI 对话选 Codex，发三次都没有任何回答。原因（账号用不了默认模型 / 工作区路由超时）
// 只剩一句「请检查 CLI 诊断日志」飘在输入框上方，不进历史、也没有下一步可点。
// 按「失败要说人话」：**分类 + 一句原因 + 一个有用的按钮**，日志不直接摊给用户；
// 「其他」类才给一个可展开的原始报错（主进程已截断、脱敏，见 shared/turnFailure.ts）。
//
// 按钮只出现在**最新那一轮**且不在忙时（MessageList 决定）：翻历史时看到旧失败卡片，
// 点「重试」把很久以前那句话再发一遍，不是用户想要的。
//
// **不替用户换模型、不改 ~/.codex/config.toml** —— 「换模型」只是打开这段对话已有的模型下拉。

//
// 2026-10-08 起是「对话卡片材质」的标准卡（chatCard.css，红色调）：红只在发丝线、眉标图标和状态点上，底色不染。
// 「其他」类的原始报错从 <details> 换成卡内披露（MotionDisclosure）；判类、按钮出现的条件一行没动（03b「Codex 回合失败要留下失败卡片」）。

import { useId, useState } from 'react'
import type { TurnFailure } from '../../../../shared/turnFailure.ts'
import { useT } from '../../i18n.ts'
import { SemanticIcon } from '../../ui/SemanticIcons'
import { ChevronDownIcon, FileIcon } from '../../ui/Icons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'

/** 打开这段对话输入框里那个模型下拉（ComposerSettings 监听 `composer-settings-open`），并把焦点给它。 */
export function openModelPicker(from: Element | null): void {
  const root = from?.closest('.agent-chat-view')
  const box = root?.querySelector('.ac-composer-box, .ac-input-wrap')
  if (!box) return
  box.dispatchEvent(new Event('composer-settings-open'))
  // 浮层下一帧才挂出来；它是 portal，按「刚打开的那份设置浮层」找下拉
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const selects = document.querySelectorAll<HTMLSelectElement>('.ac-settings-content select')
    selects[selects.length - 1]?.focus()
  }))
}

export function FailureCard({
  failure,
  onRetry,
  onPickModel,
  onSwitch,
  agentName,
  switchName
}: {
  failure: TurnFailure
  /** 有值 = 摆「重试」（重发上一条提问） */
  onRetry?: () => void
  /** 有值 = 摆「换模型」 */
  onPickModel?: (el: Element | null) => void
  /** 有值 = 摆「换 X 接着答」（重发上一条提问，由另一家接手） */
  onSwitch?: () => void
  /** 出错的这家 / 能换过去的那家；只有最新那一轮知道是谁 */
  agentName?: string
  switchName?: string
}): JSX.Element {
  const t = useT()
  const [rawOpen, setRawOpen] = useState(false)
  const rawId = useId()
  const { cause, model, detail } = failure
  const showSwitch = !!onSwitch && !!switchName
  const title =
    cause === 'model-unsupported'
      ? model ? t('chat.fail.modelTitle', { model }) : t('chat.fail.modelTitleNoName')
      : cause === 'route-timeout' ? t('chat.fail.routeTitle')
      : cause === 'network' ? t('chat.fail.networkTitle')
      : cause === 'quota' ? (agentName ? t('chat.fail.quotaTitle', { name: agentName }) : t('chat.fail.quotaTitleNoName'))
      : t('chat.fail.otherTitle')
  const body =
    cause === 'model-unsupported' ? t('chat.fail.modelBody')
      : cause === 'route-timeout' ? t('chat.fail.routeBody')
      : cause === 'network' ? t('chat.fail.networkBody')
      : cause === 'quota' ? t(showSwitch ? 'chat.fail.quotaSwitchBody' : 'chat.fail.quotaBody')
      : t('chat.fail.otherBody')
  const showModel = cause === 'model-unsupported' && onPickModel
  // 换模型类主按钮是「换模型」；其余是「重试」。模型类不摆重试：同一个模型再发一次还是同样的错。
  const showRetry = cause !== 'model-unsupported' && onRetry
  // 主按钮只有一个：额度用完时重试多半还是同样的错，换一家才是主按钮；其余情况换一家是次要的那颗
  const switchPrimary = showSwitch && cause === 'quota'
  const switchBtn = showSwitch && (
    <button type="button" className={`ac-fail-btn chat-card-btn ${switchPrimary ? 'is-primary' : 'is-secondary'}`} data-testid="ac-fail-switch" onClick={() => onSwitch!()}>
      {t('chat.fail.switch', { name: switchName! })}
    </button>
  )
  return (
    <section className="ac-fail chat-card" data-tone="danger" role="alert" data-cause={cause} aria-label={t('chat.card.turnFailed')}>
      <div className="ac-fail-head chat-card-head">
        <div className="chat-card-top">
          <span className="chat-card-eyebrow">
            <SemanticIcon kind="warning" size={14} />
            <span className="chat-card-eyebrow-text">{t('chat.card.turnFailed')}</span>
          </span>
          <span className="chat-card-status" data-status="danger"><i aria-hidden="true" />{t('chat.ml.failed')}</span>
        </div>
        <div className="ac-fail-title chat-card-title">{title}</div>
      </div>
      <p className="ac-fail-body chat-card-text">{body}</p>
      {detail && (
        <MotionDisclosure open={rawOpen} id={rawId}>
          <pre className="ac-fail-raw chat-card-pre">{detail}</pre>
        </MotionDisclosure>
      )}
      {(detail || showModel || showRetry || showSwitch) && (
        <div className="ac-fail-actions chat-card-actions">
          {detail && (
            <button
              type="button"
              className="ac-fail-detail-toggle chat-card-btn is-ghost"
              data-shrink=""
              aria-expanded={rawOpen}
              aria-controls={rawId}
              aria-label={t('chat.fail.detail')}
              onClick={() => setRawOpen((v) => !v)}
            >
              <FileIcon size={14} />
              <span className="chat-card-btn-label">{t('chat.fail.detail')}</span>
              <ChevronDownIcon size={12} className="chat-card-chevron" />
            </button>
          )}
          <span className="chat-card-grow" />
          {!switchPrimary && switchBtn}
          {showModel && (
            <button type="button" className="ac-fail-btn chat-card-btn is-primary" onClick={(e) => onPickModel!(e.currentTarget)}>
              {t('chat.fail.pickModel')}
            </button>
          )}
          {showRetry && (
            <button type="button" className={`ac-fail-btn chat-card-btn ${switchPrimary ? 'is-secondary' : 'is-primary'}`} onClick={() => onRetry!()}>
              {t('chat.fail.retry')}
            </button>
          )}
          {switchPrimary && switchBtn}
        </div>
      )}
    </section>
  )
}
