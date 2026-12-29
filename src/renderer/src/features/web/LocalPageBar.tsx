// 本机网页提示条（任务 7 · 首启 0 期安全批 S2 ②）：在地址栏与网页之间，告诉用户「这个本机网页想联网 / 想打开别处 / 想开窗，已拦下」，
// 由用户点头。主按钮做什么见 localNav.localNoticeAction；真正的放行在主进程（localPageSession.ts 的 IPC 只认本窗口的本机网页 guest）。
// 网址 / 主机名来自页面，**只当纯文本**（React 文本节点）；网页只显示 origin ＋ 路径，单行、超长用省略号。底色中性，不用彩色。
//
// **出现或内容变了之后 BAR_ARM_MS 内两颗按钮都不响应**（复核 I-1）：出条时机由页面控制，条一插进来页面被往下推，
// 主按钮正好落在刚才页面顶部的位置，页面能诱导用户在那儿点；换内容时按钮含义也变了。按时间戳判（barArmed），视觉上淡显（aria-disabled）。
import { useLayoutEffect, useRef, useState } from 'react'
import type { LocalNotice } from '../../../../shared/localPageUrl.ts'
import { CloseIcon } from '../../ui/Icons'
import { useT } from '../../i18n'
import { BAR_ARM_MS, barArmed, localNoticeAction, noticeDisplayUrl, noticeKey } from './localNav.ts'

export function LocalPageBar({ notice, onAction, onDismiss }: { notice: LocalNotice; onAction: (shownUrl: string) => void; onDismiss: () => void }): JSX.Element {
  const tr = useT()
  const act = localNoticeAction(notice)
  const key = noticeKey(notice)
  const shownAt = useRef(Date.now())
  const [armed, setArmed] = useState(false)
  useLayoutEffect(() => {
    shownAt.current = Date.now()
    setArmed(false)
    const t = window.setTimeout(() => setArmed(true), BAR_ARM_MS)
    return () => window.clearTimeout(t)
  }, [key])
  const url = notice.kind === 'net' ? '' : notice.url
  // Google 登录提示（网页节点走到 Google 登录 / 拦截页，或它开的弹窗走到那里）：不显示网址，主句一行 ＋ 第二行告诉用户怎么办
  const text =
    notice.kind === 'net' ? tr('web.local.netBlocked', { host: notice.host })
    : notice.kind === 'google' ? tr(notice.via === 'popup' ? 'web.local.googlePopup' : 'web.local.googlePage')
    : act === 'openInBrowser' ? tr('web.local.windowBlank')
    : tr('web.local.navBlocked', { url: noticeDisplayUrl(url) })
  // 允许联网之前讲明白：页面联网后读得到所在项目里的文件（密钥类文件主进程不给，localPage.netSecretFile；发版前修复 T2 / S5）。
  // 单独一行、和主句一样超长省略，全文在 title 里
  const note =
    notice.kind === 'net' ? tr('web.local.netReadsProject')
    : notice.kind === 'google' ? tr(notice.via === 'popup' ? 'web.local.googlePopupNote' : 'web.local.googlePageNote')
    : ''
  const label = act === 'allowNet' ? tr('web.local.allowNet') : act === 'openInBrowser' || act === 'openGoogle' ? tr('web.local.openInBrowser') : tr('web.local.open')
  const onActClick = (): void => { if (barArmed(shownAt.current, Date.now())) onAction(url) }
  const onCloseClick = (): void => { if (barArmed(shownAt.current, Date.now())) onDismiss() }
  return (
    <div className="web-local-bar" role="status" data-kind={notice.kind} data-armed={armed ? 'true' : 'false'}>
      <span className="web-local-text" title={note ? `${text}\n${note}` : text}>
        <span className="web-local-line">{text}</span>
        {note && <span className="web-local-line web-local-note">{note}</span>}
      </span>
      <button className="ui-btn ui-btn--primary ui-btn--sm web-local-act" aria-disabled={!armed} onClick={onActClick}>{label}</button>
      <button className="ui-btn ui-btn--icon ui-btn--sm web-local-close" aria-disabled={!armed} aria-label={tr('web.local.dismiss')} data-tip={tr('web.local.dismiss')} onClick={onCloseClick}>
        <CloseIcon size={12} />
      </button>
    </div>
  )
}
