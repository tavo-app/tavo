import { useEffect, useId, useRef } from 'react'
import { useT } from '../../i18n.ts'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import { HelpTip } from '../../ui/HelpTip'
import { MessageIcon } from '../../ui/Icons'
import { TagGlyphIcon } from '../../ui/Tag'
import { SmoothWidth } from '../../ui/motion/SmoothWidth'
import { SwapIcon } from '../../ui/motion/SwapIcon'
import { SwapText } from '../../ui/motion/SwapText.tsx'
import type { TagGlyph, TagTier, TagTone } from '../../ui/tagModel.ts'
import type { BannerEntry, BannerEntryState } from './setupEntries.ts'

/** 状态点（Tag 的 glyph，15a「标签 Tag」）：中性胶囊，颜色只在 glyph。要你操心的 = 关注档 + 提醒色；出错 = 危险色；
 *  做不了什么的 = 进行档 + 淡色。形状各不相同（色盲第二通道）。checking / ready 横幅不画，补齐只为类型完整 */
const STATE_TAG: Readonly<Record<BannerEntryState, { tier: TagTier; tone: TagTone; glyph: TagGlyph }>> = {
  needLogin: { tier: 'attention', tone: 'warn', glyph: 'clockAlert' },
  needConfig: { tier: 'attention', tone: 'warn', glyph: 'clockAlert' },
  notInstalled: { tier: 'attention', tone: 'warn', glyph: 'clockAlert' },
  runtimeMissing: { tier: 'attention', tone: 'warn', glyph: 'clockAlert' },
  listError: { tier: 'attention', tone: 'danger', glyph: 'x' },
  checkFailed: { tier: 'attention', tone: 'danger', glyph: 'x' },
  terminalOnly: { tier: 'progress', tone: 'muted', glyph: 'slash' },
  off: { tier: 'progress', tone: 'muted', glyph: 'slash' },
  unknown: { tier: 'progress', tone: 'muted', glyph: 'ring0' },
  checking: { tier: 'progress', tone: 'run', glyph: 'loop' },
  ready: { tier: 'terminal', tone: 'ok', glyph: 'check' }
}

/** 发送时把焦点送过去（nudge）：有按钮聚焦按钮，没按钮聚焦横幅自身（这时它带 tabIndex=-1）；横幅没画就什么都不做 */
export function focusNudgeTarget(button: { focus(): void } | null, banner: { focus(): void } | null): void {
  (button ?? banner)?.focus()
}

/** 显示层的保持（P2c-1 任务 14）：AgentChatView 每次重查登录态都先把 auth 清空，检测中 bannerEntryOf 回 null——
 *  同一家重查期间留住上一条（prev = 上一次画出来的那条），不先收起再展开；换了别家不留（不拿上一家的状态冒充这一家）；
 *  上一次本来就没画，检测中也不凭空冒出来。纯判定，探测逻辑一行不动 */
export function heldBannerEntry(live: BannerEntry | null, prev: BannerEntry | null, o: { detecting: boolean; selectedId: string | null }): BannerEntry | null {
  if (live) return live
  if (!o.detecting || !prev) return null
  return (prev.cli?.id ?? null) === o.selectedId ? prev : null
}

/** AgentChatView 接横幅用（外面包 MotionDisclosure）：open = 现在该不该出；entry = 要画的那条——收起的那段时间里还是最后那条，
 *  内容跟着高度一起收，不先变空；busy = 正留着上一条等重查（按钮转圈、点不了，同原来黄卡检测中禁用「重新检测」）。
 *  两个 ref 只在提交后更新（effect），渲染里只读 */
export function useHeldSetupBanner(live: BannerEntry | null, o: { detecting: boolean; selectedId: string | null }): { open: boolean; entry: BannerEntry | null; busy: boolean } {
  const prev = useRef<BannerEntry | null>(null)
  const last = useRef<BannerEntry | null>(null)
  const shown = heldBannerEntry(live, prev.current, o)
  useEffect(() => { prev.current = shown; if (shown) last.current = shown })
  return { open: !!shown, entry: shown ?? last.current, busy: !!shown && !live }
}

export function ChatSetupBanner({ entry, busy = false, nudge = 0, onAction }: { entry: BannerEntry; busy?: boolean; nudge?: number; onAction: (entry: BannerEntry) => void }): JSX.Element {
  const t = useT()
  const btn = useRef<HTMLButtonElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const uid = useId()
  useEffect(() => { if (nudge) focusNudgeTarget(btn.current, root.current) }, [nudge])
  const { cli, action, help } = entry
  const name = cli?.displayName ?? t('chat.setup.aiChat')
  const status = entry.state === 'needConfig' ? t('chat.setup.needConfig')
    : entry.state === 'needLogin' ? t('chat.setup.needLogin')
    : entry.state === 'notInstalled' ? t('chat.setup.notInstalled')
    : entry.state === 'runtimeMissing' ? t('chat.setup.runtimeMissing')
    : entry.state === 'terminalOnly' ? t('chat.setup.terminalOnly')
    : entry.state === 'off' ? t('chat.setup.off')
    : entry.state === 'listError' ? t('chat.setup.listError')
    : entry.state === 'checkFailed' ? t('chat.setup.checkFailed')
    : entry.state === 'checking' ? t('chat.setup.detecting')
    : t('chat.setupEntry.unknown')
  // 新 agent（cli.acp）的「打开面板」按状态写：没装 = 安装说明（我们不替它装）、待配置 = 开始配置、待登录同内置三家 = 登录
  const label = action === 'install' ? t('chat.setupEntry.install')
    : action === 'redetect' ? t('chat.setupEntry.redetect')
    : action === 'reconnect' ? t('chat.acp.setup.reconnect')
    : cli?.acp && entry.state === 'notInstalled' ? t('chat.setupEntry.guide')
    : cli?.acp && entry.state === 'needConfig' ? t('chat.setupEntry.start')
    : cli?.auth === 'provider-key' ? t('chat.setupEntry.setup')
    : t('chat.setupEntry.login')
  const tag = STATE_TAG[entry.state]
  const nameId = `${uid}n`, statusId = `${uid}s`, helpId = `${uid}h`
  return (
    <div ref={root} className="ac-setup-banner" role="status" data-setup-banner={cli?.id ?? ''} data-setup-state={entry.state} tabIndex={action ? undefined : -1}
      aria-labelledby={`${nameId} ${statusId}`} aria-describedby={help ? helpId : undefined}>
      <SwapIcon id={cli?.id ?? ''}>{cli ? <CliBrandIcon cliId={cli.id} bundled={cli.bundled} /> : <MessageIcon size={16} aria-hidden="true" />}</SwapIcon>
      <span className="ac-setup-banner-text">
        <strong id={nameId}><SmoothWidth><SwapText text={name} /></SmoothWidth></strong>
        <span id={statusId} className="ui-chip ui-tag ui-chip--status" data-tier={tag.tier} data-tone={tag.tone}>
          <SwapIcon id={`${tag.glyph}.${tag.tone}`}><TagGlyphIcon glyph={tag.glyph} tone={tag.tone} /></SwapIcon>
          <span className="ui-tag-t"><SmoothWidth truncate><SwapText text={status} /></SmoothWidth></span>
        </span>
        {help && <HelpTip text={help} label={`${name} · ${status}`} />}
        {help && <span id={helpId} hidden>{help}</span>}
      </span>
      {action && <button ref={btn} type="button" className="ui-btn ui-btn--sm" data-action="setup-banner" data-setup-action={action}
        disabled={busy} aria-busy={busy || undefined} onClick={() => onAction(entry)}><SmoothWidth><SwapText text={label} /></SmoothWidth></button>}
    </div>
  )
}
