// 设置 → 关于与开源致谢（2026-09-29）。
// 上半是人工挑的重点致谢（src/shared/ossCredits.ts：真正借鉴的放最前 + 语音模型的署名义务），
// 下半是构建时自动生成的完整第三方许可清单（scripts/gen-third-party-notices.mjs → out/renderer/third-party-notices.txt），
// 点开才读，不常驻内存。开发模式下没有这个文件，照实说。
// 文案在 settings 词典（settings.about.*）；致谢条目本身的中英文在 ossCredits.ts 里成对写。
import { useState } from 'react'
import { MODEL_CREDITS, OSS_CREDITS, ossText, type OssCredit } from '../../../../shared/ossCredits'
import { useLang, useT, getLang } from '../../i18n.ts'
import { shownVersion } from '../../ui/shownVersion.ts'

function Credit({ c }: { c: OssCredit }): JSX.Element {
  const lang = useLang()
  return (
    <div className="cset-credit">
      <div className="cset-credit-head">
        {c.url ? (
          <a
            className="cset-link"
            href="#"
            onClick={(e) => {
              e.preventDefault()
              void window.api.shell.openExternal(c.url!)
            }}
          >
            {ossText(c.name, lang)}
          </a>
        ) : (
          // 汇总类条目（设计选型台里的一批开源设计系统）没有单一上游，不做成链接
          <span>{ossText(c.name, lang)}</span>
        )}
        <span className="cset-credit-license">{ossText(c.license, lang)}</span>
      </div>
      <div className="cset-sub">{ossText(c.author, lang)} · {ossText(c.role, lang)}</div>
    </div>
  )
}

export function AboutPanel(): JSX.Element {
  const t = useT()
  const [notices, setNotices] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const featured = OSS_CREDITS.filter((c) => c.featured)
  const rest = OSS_CREDITS.filter((c) => !c.featured)
  const load = async (): Promise<void> => {
    setLoading(true)
    try {
      const r = await fetch('./third-party-notices.txt')
      setNotices(r.ok ? await r.text() : t('settings.about.noticesMissing'))
    } catch {
      setNotices(t('settings.about.noticesMissing'))
    } finally {
      setLoading(false)
    }
  }
  const key = (c: OssCredit): string => ossText(c.name, 'en')
  // 官网页面按界面语言开对应版本（英文页在 /en/ 下）；在点击时取语言，切换后不用重开设置
  const site = (page: string): void => void window.api.shell.openExternal(`https://eas.biily.top/${getLang() === 'en' ? 'en/' : ''}${page}`)
  return (
    <>
      <section className="cset-group">
        <h3>{t('settings.about.help')}</h3>
        <div className="cset-card ui-card">
          <div className="cset-actions">
            <button className="cset-btn ui-btn" onClick={() => site('manual.html')}>{t('settings.about.manual')}</button>
            <button className="cset-btn ui-btn" onClick={() => site('changelog.html')}>{t('settings.about.changelog')}</button>
            <button className="cset-btn ui-btn" onClick={() => site('privacy.html')}>{t('settings.about.privacy')}</button>
          </div>
        </div>
      </section>
      <section className="cset-group">
        <h3>{t('settings.about.featured')}</h3>
        <div className="cset-card ui-card">
          {/* settings-help-allow: 关于页正文（致谢） */}
          <div className="cset-note">{t('settings.about.thanks', { version: shownVersion() })}</div>
          {featured.map((c) => <Credit key={key(c)} c={c} />)}
        </div>
      </section>
      <section className="cset-group">
        <h3>{t('settings.about.foundation')}</h3>
        <div className="cset-card ui-card">{rest.map((c) => <Credit key={key(c)} c={c} />)}</div>
      </section>
      <section className="cset-group">
        <h3>{t('settings.about.models')}</h3>
        <div className="cset-card ui-card">
          {/* settings-help-allow: 关于页正文（模型来源与许可） */}
          <div className="cset-note">{t('settings.about.modelsNote')}</div>
          {MODEL_CREDITS.map((c) => <Credit key={key(c)} c={c} />)}
        </div>
      </section>
      <section className="cset-group">
        <h3>{t('settings.about.full')}</h3>
        <div className="cset-card ui-card">
          {/* settings-help-allow: 关于页正文（许可原文说明） */}
          <div className="cset-note">{t('settings.about.fullNote')}</div>
          <div className="cset-actions">
            <button className="cset-btn ui-btn" disabled={loading} onClick={() => void load()}>
              {loading ? t('settings.about.loading') : notices ? t('settings.about.reload') : t('settings.about.view')}
            </button>
          </div>
          {notices && <pre className="cset-pre cset-notices">{notices}</pre>}
        </div>
      </section>
    </>
  )
}
