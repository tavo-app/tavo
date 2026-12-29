import { useId, type ReactNode } from 'react'
import { useT } from '../../i18n'
import { FolderIcon, SendIcon, TerminalIcon, UsersIcon } from '../../ui/Icons'
import './projectStart.css'


/** 「Bot 协作」胶囊里的内容；FrameBotEntryButton（asChoice）和分屏空态共用 */
export function StartChoiceContents({ bot = false }: { bot?: boolean }) {
  const t = useT()
  return (
    <>
      {bot ? <UsersIcon size={14} aria-hidden="true" /> : null}
      <span className="ps-label">{t(bot ? 'teamUi.bot.start.bot' : 'teamUi.bot.start.chat')}</span>
    </>
  )
}

export function ProjectStartCard({
  name,
  botAction,
  onChat,
  onTerminal,
  busy,
  error,
  menuHint = false
}: {
  name: string
  botAction: ReactNode
  onChat: () => void
  onTerminal: () => void
  busy: boolean
  error: string
  /** 画布上的空 Frame 右键有菜单（新建 / 插件 / 组件），提示一句；分屏空态右键没有这个菜单，不提示 */
  menuHint?: boolean
}) {
  const t = useT(),
    keysId = useId(),
    shortcuts = (['dialogs.app.hintKeys', 'dialogs.app.hintPreview', 'dialogs.app.hintSwitch'] as const).map((k) => t(k)).join('\n')
  return (
    <div className="project-start-host">
      <section className="ps-welcome" aria-label={name} data-project-start>
        <p className="ps-crumb" title={name}>
          <FolderIcon size={14} aria-hidden="true" />
          <span>{name}</span>
        </p>
        <h2>{t('teamUi.bot.start.ask')}</h2>
        <button
          type="button"
          className="project-start-choice ps-compose"
          onClick={onChat}
          data-start-chat
          disabled={busy}
          aria-label={t('teamUi.bot.start.chat')}
        >
          <span className="ps-compose-text">{t('teamUi.bot.start.chatPrompt')}</span>
          <span className="ps-compose-send" aria-hidden="true">
            <SendIcon size={16} />
          </span>
        </button>
        <div className="ps-support">
          {botAction}
          <button className="ps-terminal" type="button" onClick={onTerminal} disabled={busy}>
            <TerminalIcon size={14} aria-hidden="true" />
            {t('teamUi.bot.start.terminal')}
          </button>
          <button
            type="button"
            className="ps-terminal ps-keys"
            data-tip={shortcuts}
            data-tip-pin=""
            data-tip-prose=""
            aria-describedby={keysId}
          >
            {t('teamUi.bot.start.shortcuts')}
            <span id={keysId} hidden>
              {shortcuts}
            </span>
          </button>
        </div>
        {menuHint && <p className="ps-hint">{t('teamUi.bot.start.menuHint')}</p>}
        {error && <p role="alert">{error}</p>}
      </section>
    </div>
  )
}
