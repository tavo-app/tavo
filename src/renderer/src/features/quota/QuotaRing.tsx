// 额度的「图标环」与披露面板（2026-10-08 起取代原来的纯文字 pill，设计稿见
// docs/reports/2026-10-07-quota-rings-design.html；2026-10-11 起常驻那一层有三种形式可选）。
//
// 三层渐进披露：
//   L0 常驻   默认「图标环」：品牌图标 + 外圈进度环，不带数字，图标比 10-08 那版小一圈；
//             设置 › 外观 › 额度显示 里可改成「图标环 + 百分比」或「文字」（quotaMode.ts）
//   L1 悬停   各窗口已用 %、进度条、还有多久重置、更新于几分钟前（三种形式一致）
//   L2 点击   固定面板，并多出「按模型 / 数据来源」（三种形式一致）
// 本文件只管长相；哪几家、悬停/固定状态、让位规则都在 QuotaBar.tsx，
// 画几圈、数字取哪个在 segments.ts 的 ringModel / textModel（纯函数、有单测）。

import { createPortal } from 'react-dom'
import { ClaudeIcon, CodexIcon } from '../../ui/Icons'
import { appIconSrc } from '../../ui/appIcon'
import type { T } from '../../../../shared/i18n/index.ts'
import { isHot, type QuotaWindow } from '../../../../shared/quota'
import { agoLabel, untilReset, windowLabel } from './quotaLabels'
import { showsIcon, showsNumber, type QuotaMode } from './quotaMode'
import { arcPercent, type QuotaBrand, type QuotaSegment, type RingModel, type TextModel } from './segments'
import { PopExit } from '../../ui/PopExit'

/** 圆盘里的品牌图标。omp 用 app 图标（它在界面上就叫「原生 Harness」，没有自己的商标）。
 *  Codex 的花结是黑的，所以盘底跟文字色走，两个主题下都看得清。 */
export function BrandDisc({ brand, size }: { brand: QuotaBrand; size: number }): JSX.Element {
  const glyph = Math.round(size * 0.62)
  return (
    <span className={`qb-disc ${brand}`} style={{ width: size, height: size }}>
      {brand === 'claude' ? <ClaudeIcon size={glyph} /> : brand === 'codex' ? <CodexIcon size={glyph} /> : (
        <img src={appIconSrc(size)} alt="" aria-hidden="true" draggable={false} />
      )}
    </span>
  )
}

export const RING_PX = { float: 28, inline: 24 } as const
/** 盘的直径：双环时要给内圈让位（外径的一半），单环可以大一点 */
const discPx = (ring: number, dual: boolean): number => Math.round(ring * (dual ? 0.5 : 0.66))

const RING_R = [17.5, 13] // viewBox 40：外圈、内圈；线宽 3，两圈之间留 1.5 的缝
const stateOf = (w: QuotaWindow): 'hot' | 'ok' => (isHot(w) ? 'hot' : 'ok')

function Ring({ r, window: w, dashed }: { r: number; window?: QuotaWindow; dashed?: boolean }): JSX.Element {
  const c = 2 * Math.PI * r
  const arc = w ? arcPercent(w.percent) : 0
  return (
    <>
      <circle className={`qb-track${dashed ? ' dashed' : ''}`} cx="20" cy="20" r={r} strokeWidth="3" />
      {arc > 0 && w && (
        <circle className={`qb-arc ${stateOf(w)}`} cx="20" cy="20" r={r} strokeWidth="3" strokeDasharray={c} strokeDashoffset={c * (1 - arc / 100)} />
      )}
    </>
  )
}

/** 一颗图标环：品牌盘 + 外圈（短窗口）/ 内圈（长窗口）。额度条和设置页的预览共用 */
function RingGlyph({ brand, rings, unavailable, px }: { brand: QuotaBrand; rings: QuotaWindow[]; unavailable: boolean; px: number }): JSX.Element {
  const dual = rings.length === 2
  return (
    <span className="qb-ring-wrap" style={{ width: px, height: px }}>
      <svg className="qb-ring" viewBox="0 0 40 40" aria-hidden="true">
        {unavailable ? <Ring r={RING_R[0]} dashed /> : rings.map((w, i) => <Ring key={i} r={RING_R[i]} window={w} />)}
      </svg>
      <span className="qb-ring-icon"><BrandDisc brand={brand} size={discPx(px, dual)} /></span>
    </span>
  )
}

export interface ChipProps {
  seg: QuotaSegment
  model: RingModel | null
  /** 「文字」形式用的数据；其它形式传 null */
  text: TextModel | null
  mode: QuotaMode
  variant: 'float' | 'inline'
  tr: T
  /** 面板是否正对着这个图标开着 */
  open: boolean
  onEnter: (el: HTMLElement) => void
  onLeave: () => void
  onToggle: (el: HTMLElement) => void
}

export function QuotaRingChip({ seg, model, text, mode, variant, tr, open, onEnter, onLeave, onToggle }: ChipProps): JSX.Element | null {
  const unavailable = !!seg.unavailable
  if (!unavailable && !model) return null
  const rings = unavailable ? [] : model!.rings
  const top = unavailable ? null : model!.top
  const hot = !!top && isHot(top)
  const asText = !showsIcon(mode)
  const detail = seg.consentOff && unavailable
    ? tr('shell.quota.consentOff')
    : seg.pendingRead && unavailable
    ? tr('shell.quota.pending')
    : unavailable
    ? tr('shell.quota.unavailable')
    : rings.map((w) => tr('shell.quota.chipAriaItem', { label: 'modelId' in w ? String((w as { modelId: string }).modelId) : windowLabel(tr, w.windowMinutes), p: w.percent })).join(' · ')
  return (
    <button
      type="button"
      className={`qb-chip${unavailable ? ' dim' : ''}${asText ? ' qb-tx' : ''}`}
      data-brand={seg.brand}
      data-provider={seg.brand === 'omp' && seg.id.startsWith('omp:') ? seg.id.slice(4) : undefined}
      aria-expanded={open}
      aria-label={tr('shell.quota.chipAria', { name: seg.name, detail })}
      onPointerEnter={(e) => onEnter(e.currentTarget)}
      onPointerLeave={onLeave}
      onFocus={(e) => onEnter(e.currentTarget)}
      onBlur={onLeave}
      onClick={(e) => onToggle(e.currentTarget)}
    >
      {asText ? (
        <>
          <span className="qb-tx-name">{seg.name}</span>
          {unavailable || !text
            ? <span className="qb-tx-pct">—</span>
            : text.items.map((it, i) => <span key={i} className={`qb-tx-pct${it.hot ? ' hot' : ''}`}>{it.percent}%</span>)}
        </>
      ) : (
        <>
          <RingGlyph brand={seg.brand} rings={rings} unavailable={unavailable} px={RING_PX[variant]} />
          {showsNumber(mode) && <span className={`qb-num${hot ? ' hot' : ''}`}>{unavailable ? '—' : `${top!.percent}%`}</span>}
        </>
      )}
    </button>
  )
}

// ── 设置页的预览 ─────────────────────────────────────────────────────────
// 设置 › 外观 › 额度显示 的三张卡里各画一份这一形式的样子。数据是写死的示例
// （不读真实额度：设置页开着时额度条可能没数据，预览却必须总是看得到），长相与额度条同一套组件。
const sample = (percent: number): QuotaWindow => ({ percent, at: 0, src: 'api' })
const PREVIEW: { id: QuotaBrand; name: string; rings: QuotaWindow[] }[] = [
  { id: 'codex', name: 'Codex', rings: [sample(27), sample(18)] },
  { id: 'claude', name: 'Claude Code', rings: [sample(2), sample(6)] }
]

export function QuotaPreview({ mode }: { mode: QuotaMode }): JSX.Element {
  const asText = !showsIcon(mode)
  return (
    <span className={`qb qb-prev qb-m-${mode}`} aria-hidden="true">
      {PREVIEW.map((p) => {
        const top = p.rings.reduce((a, b) => (b.percent > a.percent ? b : a))
        return (
          <span key={p.id} className={`qb-chip${asText ? ' qb-tx' : ''}`} data-brand={p.id}>
            {asText ? (
              <>
                <span className="qb-tx-name">{p.name}</span>
                {p.rings.map((w, i) => <span key={i} className="qb-tx-pct">{w.percent}%</span>)}
              </>
            ) : (
              <>
                <RingGlyph brand={p.id} rings={p.rings} unavailable={false} px={RING_PX.float} />
                {showsNumber(mode) && <span className="qb-num">{top.percent}%</span>}
              </>
            )}
          </span>
        )
      })}
    </span>
  )
}

function WindowRow({ label, raw, w, now, tr }: { label: string; raw?: boolean; w: QuotaWindow; now: number; tr: T }): JSX.Element {
  const h = isHot(w)
  const reset = untilReset(tr, w.resetsAt, now)
  return (
    <div className="qb-win">
      <div className="qb-win-l"><span className={`qb-win-name${raw ? ' raw' : ''}`}>{label}</span><span className={h ? 'hot' : ''}>{tr('shell.quota.used', { p: w.percent })}</span></div>
      <div className="qb-bar"><i className={h ? 'hot' : ''} style={{ width: `${arcPercent(w.percent)}%` }} /></div>
      {reset && <div className="qb-win-s">{tr('shell.quota.resetsIn', { time: reset })}</div>}
    </div>
  )
}

const PANEL_W = 268

export interface OmpQuotaProviderOption {
  id: string
  name: string
  status: 'ready' | 'unavailable' | 'unknown'
  percent?: number
}

export interface OmpQuotaActions {
  providers: OmpQuotaProviderOption[]
  pinnedProvider: string | null
  onPinProvider: (provider: string) => void
  onRestoreFollow: () => void
}

export function OmpQuotaProviderList({ providers, pinnedProvider, onPinProvider, onRestoreFollow, tr }: OmpQuotaActions & { tr: T }): JSX.Element {
  return (
    <div className="qb-omp-list">
      <div className="qb-kv head"><span>{tr('shell.quota.providerList')}</span><span>{pinnedProvider ? tr('shell.quota.pinned') : tr('shell.quota.following')}</span></div>
      {providers.map((provider) => (
        <button type="button" className={`qb-omp-row${pinnedProvider === provider.id ? ' on' : ''}`} data-provider-pin={provider.id} key={provider.id} onClick={() => onPinProvider(provider.id)}>
          <span>{provider.name}</span>
          <span>{provider.status === 'unknown' ? tr('shell.quota.unknown') : provider.percent === undefined ? tr('shell.quota.noData') : `${provider.percent}%`}</span>
        </button>
      ))}
      <div className="qb-omp-actions">
        <small>{tr('shell.quota.pinNote')}</small>
        {pinnedProvider && <button type="button" data-action="restore-follow" onClick={onRestoreFollow}>{tr('shell.quota.restoreFollow')}</button>}
      </div>
    </div>
  )
}

export interface PanelProps {
  seg: QuotaSegment
  model: RingModel | null
  now: number
  tr: T
  /** 点击固定后才有的 L2 内容 */
  pinned: boolean
  anchor: DOMRect
  onEnter: () => void
  onLeave: () => void
  /** 「开启额度读取」——只在 seg.consentOff 时出现。点它 = 用户看过说明后的显式同意 */
  onEnableApi?: () => void
  /** 「读取」——只在 seg.pendingRead 时出现（F8：同意了、还扣着没读）。点它 = 放行读钥匙串 */
  onReadNow?: () => void
  omp?: OmpQuotaActions
}

/** 额度直连未启用时的说明 + 开启按钮。**说明写全**（读哪个钥匙串项、调哪个地址、不落盘不外传）——
 *  这个按钮就是那次「显式同意」，用户得知道自己同意的是什么。 */
function ConsentOffNote({ tr, onEnableApi }: { tr: T; onEnableApi?: () => void }): JSX.Element {
  return (
    <div className="qb-consent">
      <p className="qb-pop-note"><b>{tr('shell.quota.consentOff')}</b>{tr('shell.quota.consentOffBody')}</p>
      <button type="button" className="qb-consent-btn ui-btn ui-btn--sm ui-btn--primary" onClick={onEnableApi}>{tr('shell.quota.consentEnable')}</button>
    </div>
  )
}

/** 同意了、还没读时的说明 + 「读取」按钮（与 ConsentOffNote 同骨架）。说明写清：点了 macOS 可能会问一次、拒绝就不再问 */
function PendingReadNote({ tr, onReadNow }: { tr: T; onReadNow?: () => void }): JSX.Element {
  return (
    <div className="qb-consent" data-quota-pending="">
      <p className="qb-pop-note"><b>{tr('shell.quota.pending')}</b>{tr('shell.quota.pendingBody')}</p>
      <button type="button" className="qb-consent-btn ui-btn ui-btn--sm ui-btn--primary" onClick={onReadNow}>{tr('shell.quota.pendingRead')}</button>
    </div>
  )
}

export function QuotaPanel({ seg, model, now, tr, pinned, anchor, onEnter, onLeave, onEnableApi, onReadNow, omp }: PanelProps): JSX.Element {
  const cx = anchor.left + anchor.width / 2
  const left = Math.min(Math.max(8, cx - 40), Math.max(8, window.innerWidth - PANEL_W - 14))
  const rows: { key: string; label: string; raw?: boolean; w: QuotaWindow }[] = !model
    ? []
    : model.windows.length
      ? model.windows.map((w, i) => ({ key: `w${i}`, label: windowLabel(tr, w.windowMinutes), w }))
      : model.models.map((w) => ({ key: w.modelId, label: w.modelId, raw: true, w }))
  // 有账号级窗口时，按模型的明细放进 L2；没有时它们就是 L1 的主体（上面已列）
  const extraModels = pinned && model && model.windows.length ? model.models : []
  const latest = model ? Math.max(...[...model.windows, ...model.models].map((w) => w.at)) : seg.q.updatedAt
  return createPortal(
    <PopExit><div
      className="qb-pop"
      role="dialog"
      aria-label={seg.name}
      style={{ left, top: anchor.bottom + 8, width: PANEL_W, ['--arrow' as string]: `${cx - left - 5}px` }}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
    >
      <header>
        <BrandDisc brand={seg.brand} size={20} />
        <b>{seg.name}</b>
        {seg.q.planType && <i>{seg.q.planType}</i>}
      </header>
      {seg.consentOff && seg.unavailable ? (
        <ConsentOffNote tr={tr} onEnableApi={onEnableApi} />
      ) : seg.pendingRead && seg.unavailable ? (
        <PendingReadNote tr={tr} onReadNow={onReadNow} />
      ) : seg.unavailable ? (
        <p className="qb-pop-note">{tr('shell.quota.unavailableTip')}</p>
      ) : (
        <>
          {rows.map((r) => <WindowRow key={r.key} label={r.label} raw={r.raw} w={r.w} now={now} tr={tr} />)}
          {pinned && (
            <div className="qb-more">
              {extraModels.length > 0 && (
                <>
                  <div className="qb-kv head"><span>{tr('shell.quota.detail.models')}</span><span /></div>
                  {extraModels.map((m) => <div className="qb-kv" key={m.modelId}><span>{m.modelId}</span><span>{tr('shell.quota.used', { p: m.percent })}</span></div>)}
                </>
              )}
              {model && model.top && (
                <div className="qb-kv"><span>{tr('shell.quota.detail.source')}</span><span>{tr(`shell.quota.src.${model.top.src}`)}</span></div>
              )}
            </div>
          )}
          {seg.consentOff && pinned && <ConsentOffNote tr={tr} onEnableApi={onEnableApi} />}
          {seg.pendingRead && pinned && <PendingReadNote tr={tr} onReadNow={onReadNow} />}
          <div className="qb-foot">
            <span>{tr('shell.quota.updated', { ago: agoLabel(tr, latest, now) })}</span>
            <span>{pinned ? tr('shell.quota.pinnedHint') : tr('shell.quota.pinHint')}</span>
          </div>
        </>
      )}
      {omp && <OmpQuotaProviderList {...omp} tr={tr} />}
    </div></PopExit>,
    document.body
  )
}
