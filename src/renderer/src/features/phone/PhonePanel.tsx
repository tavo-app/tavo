// 设置里的「手机端」那一页：开关、二维码、配对确认、设备表。
//
// **界面是给能力配的壳。** 判断都在别处（main/phone/pairing.ts 的状态机、
// main/phone/lan.ts 挑网卡、features/phone/collect.ts 挑数据），各自有单测。
// 这里只做三件事：把状态显示出来、把按钮接到 IPC、把代价说清楚。
//
// ── 一条不能省的文案纪律 ──────────────────────────────────────────
// 这个开关会**在局域网上开一个端口**。开关旁边必须写清楚这件事，
// 而且要写在打开**之前**看得到的地方 —— 打开之后才说等于没说。
import { useEffect, useState } from 'react'

import type { PhoneStatus } from '../../../../shared/types'
import { BellIcon, CheckIcon, CloseIcon, GlobeIcon, PhoneIcon, PlugIcon, TrashIcon } from '../../ui/Icons'
import { snapshotThenPush, useSubscription } from '../../ui/effects.ts'
import { HelpTip } from '../../ui/HelpTip'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { SwapText } from '../../ui/motion/SwapText.tsx'
import { pairUrl } from './pairPayload'
import { encodeQR } from './qr'
import { useT } from '../../i18n.ts'
import { PhonePinSection } from './PhonePinSection'
import { auditDetail } from './auditDetail'
import type { T } from '../../../../shared/i18n/index.ts'
import { isEntDenyCode } from '../../../../shared/tunnelEntitlement.ts'

/** 配对码的有效期，跟主进程的 PAIR_TTL_MS 对齐。
 *  **两处写死同一个数字是有意的**：这里只用来画倒计时，真正的判定在主进程；
 *  就算这个数字漂了，也只是倒计时不准，不会让一张过期的码被认下来。 */
const TTL_MS = 60_000

function Qr({ text }: { text: string }): JSX.Element {
  const tr = useT()
  const m = encodeQR(text)
  // **编不出来要说出来。** 原来这里 return null —— 界面上就是一片空白，
  // 而空白看起来跟「还没生成」一模一样，不看代码根本查不出发生了什么。
  // 载荷设计上已经保证装得下（见 pairPayload.ts 的测试），这里是最后一道
  if (!m)
    return (
      <div className="ph-qr-fail">
        {tr('shell.phone.qrFail', { n: new TextEncoder().encode(text).length })}
        <br />
        {tr('shell.phone.qrFailHint')}
      </div>
    )
  const n = m.length
  const q = 2 // 静区（quiet zone）：规范要求 4 个模块，这里给 2 —— 白底卡片本身还有 padding
  const size = n + q * 2
  // 用一条条 rect 画，不用 canvas —— 这样它天然是矢量的，缩放/截图都清楚，
  // 也不用管 devicePixelRatio
  const rects: JSX.Element[] = []
  for (let r = 0; r < n; r++) {
    let c = 0
    while (c < n) {
      if (!m[r][c]) {
        c++
        continue
      }
      let w = 1
      while (c + w < n && m[r][c + w]) w++ // 同一行连续的黑块合成一个 rect，省节点
      rects.push(<rect key={`${r}-${c}`} x={c + q} y={r + q} width={w} height={1} />)
      c += w
    }
  }
  return (
    // settings-help-allow: 二维码本身，不是图标
    <svg className="ph-qr" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges">
      <rect x="0" y="0" width={size} height={size} fill="#fff" />
      <g fill="#0b0d13">{rects}</g>
    </svg>
  )
}

/** 配对区里没有二维码时的那一块：一句标题 + 至多一个主按钮。
 *  · 局域网口开着：原来的「要连一台新手机？ / 生成配对码」（码过期了是「这张码过期了 / 换一张」）。
 *  · 局域网口关着（2026-11-27，按需跟随）：标题是现在的状态，为什么进「?」；只有「关着、当前网络能开」给一个「在当前网络上打开」。
 *    配对码是给同一个局域网里的手机用的，口没开时生成了也没法用，所以这时不出「生成配对码」（主进程的 phone:newCode 也会拒）。
 *    状态由主进程给（PhoneStatus.lanNote），这里不自己猜网络。
 *  几种状态共用这一块、不各写一份：标题和按钮上的字换句走 SwapText，按钮出现 / 消失走 MotionDisclosure（15a「状态过渡小件」「行内展开 / 折叠」），
 *  状态变了不一帧换掉、块的高度不硬跳。 */
function PairPrompt({ st, expired, busy, onNewCode, onOpenLan }: {
  st: PhoneStatus; expired: boolean; busy: boolean; onNewCode: () => void; onOpenLan: () => void
}): JSX.Element {
  const tr = useT()
  const note = st.url ? null : (st.lanNote ?? 'opening')
  const title =
    note === null ? (expired ? tr('shell.phone.codeExpired') : tr('shell.phone.newPhone'))
    : note === 'opening' ? tr('shell.phone.lan.opening')
    : note === 'idle' ? tr('shell.phone.lan.idle')
    : note === 'public' ? tr('shell.phone.lan.public')
    : tr('shell.phone.lan.noAddress')
  const help =
    note === null ? tr('shell.phone.codeTtl', { n: TTL_MS / 1000 })
    : note === 'idle' ? tr('shell.phone.lan.idleHelp')
    : note === 'public' ? tr('shell.phone.lan.publicHelp')
    : note === 'no-address' ? tr('shell.phone.lan.noAddressHelp')
    : ''
  const act: { kind: 'code' | 'lan'; label: string } | null =
    note === null ? { kind: 'code', label: expired ? tr('shell.phone.regenerate') : tr('shell.phone.generate') }
    : note === 'idle' ? { kind: 'lan', label: tr('shell.phone.lan.open') }
    : null
  // 按钮收起的那一小段还要画着上一个按钮（MotionDisclosure 收完才卸载内容）。渲染期间按 props 推导，同 SwapText 的写法
  const [shown, setShown] = useState(act)
  if (act && (act.kind !== shown?.kind || act.label !== shown.label)) setShown(act)
  const btn = act ?? shown
  return (
    <div className="ph-pair-r" data-phone-lan={note ?? undefined}>
      <div className="ph-pair-t">
        <span role="status"><SwapText text={title} /></span>
        {help && <HelpTip text={help} label={title} />}
      </div>
      {/* 和标题之间的间距收在 .ph-pair-act-in 里（随按钮一起折叠），不靠外层的 gap：否则收起到底还剩一条空隙，卸载的那一下会跳 */}
      <MotionDisclosure open={!!act} id="ph-pair-act" className="ph-pair-act">
        {() => btn && (
          <div className="ph-pair-act-in">
            <button
              className="ph-btn ui-btn ui-btn--primary"
              data-phone-act={btn.kind}
              disabled={busy || !act}
              onClick={btn.kind === 'lan' ? onOpenLan : onNewCode}
            >
              <SwapText text={btn.label} />
            </button>
          </div>
        )}
      </MotionDisclosure>
    </div>
  )
}

export function PhonePanel(): JSX.Element {
  const tr = useT()
  const [st, setSt] = useState<PhoneStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  /** 倒计时靠它每秒重渲染一次。**不存剩余秒数** —— 存了就会和真实时间漂移，
   *  每次现算 codeAt + TTL - now 才不会。 */
  const [, tick] = useState(0)

  useSubscription(snapshotThenPush(() => window.api.phone.status(), (cb) => window.api.phone.onStatus(cb)), setSt)
  useEffect(() => {
    // 打开这一页 = 人在电脑前、要用它：局域网口关着的话，在当前网络上打开（按需跟随，main/phone/lanFollow.ts 的 'panel'）。
    // 只在打开这一页的那一下说一次——页面一直开着不等于「换到哪个网络都跟着开」，之后要开得点下面那个按钮。总开关关着时主进程什么都不做
    void window.api.phone.wantLan()
  }, [])

  // 只在有码的时候跑这个定时器 —— 平时不开着一个每秒醒一次的东西
  useEffect(() => {
    if (!st?.code) return
    const t = window.setInterval(() => tick((n) => n + 1), 1000)
    return () => window.clearInterval(t)
  }, [st?.code])

  const left = st?.codeAt ? Math.max(0, Math.ceil((st.codeAt + TTL_MS - Date.now()) / 1000)) : 0
  const expired = !!st?.code && left <= 0

  const run = async (fn: () => Promise<{ ok: boolean; error?: string }>): Promise<void> => {
    setBusy(true)
    setErr('')
    try {
      const r = await fn()
      if (!r.ok && r.error) setErr(r.error)
    } finally {
      setBusy(false)
    }
  }

  if (!st) return <div className="cset-sec ui-card ph-loading">{tr('shell.phone.loading')}</div>

  return (
    // 外层已经是 SettingGroup 的卡片（2026-11-02：原来这里又套了一层 cset-sec ui-card，卡里套卡）
    <div className="ph">
      {/* ── 总开关 ────────────────────────────────────────────── */}
      <label className="ph-row has-tile">
        {/* 拨杆：共享 .ui-switch（2026-11-19；原来是没上样式的原生白方框）。仍是 input[type=checkbox]，验收脚本照点 */}
        <input
          type="checkbox"
          role="switch"
          className="ui-switch"
          checked={st.enabled}
          disabled={busy}
          onChange={(e) => void run(() => window.api.phone.enable(e.target.checked))}
        />
        {/* 行首图标块认人、开关挪到右边（只改 CSS order，DOM 顺序不变，验收脚本照点 input）。2026-11-02 设置页图标与文案第一批 */}
        <span className="ui-tile" aria-hidden="true"><PhoneIcon size={16} /></span>
        <span className="ph-row-b">
          <b>{tr('shell.phone.enableTitle')}</b>
          {/* **代价写在打开之前**：这行字在开关旁边，不是打开之后才出现的提示（2026-11-02 压成一行，其余说明进「?」） */}
          <span className="ph-note">{tr('shell.phone.enableLine')}</span>
        </span>
      </label>

      {err && <div className="ph-err">{err}</div>}

      {st.enabled && !st.running && (
        <div className="ph-err">
          {tr('shell.phone.serverDownA')}
          <button className="ph-link" onClick={() => void run(() => window.api.phone.restart())}>
            {tr('shell.phone.retry')}
          </button>
        </div>
      )}

      {st.enabled && st.running && (
        <>
          {/* 有人扫了码 / 在外面申请绑定：等你点允许 —— 2026-10-03 起改成全局弹窗（PairRequestHost），任何页面都弹 */}

          {/* ── 配对区 ─────────────────────────────────────────── */}
          {!st.claimingName && (
            <div className="ph-pair">
              {/* **url 也要判。** 原来只判了 code，url 为 null 时模板字符串
                  会编出一个 `null/?c=ABC123` 的二维码 —— 扫出来是个打不开的地址 */}
              {st.code && st.url && !expired ? (
                <>
                  <Qr
                    text={pairUrl({
                      url: st.url,
                      code: st.code,
                      pin: st.pin,
                      secureUrl: st.secureUrl
                    })}
                  />
                  <div className="ph-pair-r">
                    <div className="ph-pair-t">{tr('shell.phone.scanIt')}<HelpTip text={tr('shell.phone.scanHelp')} label={tr('shell.phone.scanIt')} /></div>
                    <div className="ph-code">
                      {tr('shell.phone.code')}<b>{st.code}</b>
                      <span className="ph-left">{tr('shell.phone.expiresIn', { n: left })}</span>
                    </div>
                    {/* 手输兜底：有些手机的相机不认局域网 http 地址 */}
                    <div className="ph-url">{tr('shell.phone.urlFallback', { url: st.url })}</div>
                  </div>
                </>
              ) : (
                <PairPrompt
                  st={st}
                  expired={expired}
                  busy={busy}
                  onNewCode={() => void run(() => window.api.phone.newCode())}
                  onOpenLan={() => void run(() => window.api.phone.wantLan())}
                />
              )}
            </div>
          )}

          {/* ── 在外面也能连（隧道）────────────────────────────────
              2026-10-02 补上界面：之前只有主进程接口，用户打不开它。
              **代价与边界写在开关旁边**：经谁中转、中转能看到什么、谁能用这条路 */}
          <label className="ph-row ph-tunnel has-tile">
            <input
              type="checkbox"
              role="switch"
              className="ui-switch"
              checked={st.tunnel.enabled}
              disabled={busy}
              onChange={(e) => void run(() => window.api.phone.setTunnel({ enabled: e.target.checked }))}
            />
            <span className="ui-tile" aria-hidden="true"><GlobeIcon size={16} /></span>
            <span className="ph-row-b">
              <b>{tr('shell.phone.tunnelTitle')}<HelpTip text={tr('shell.phone.tunnelHelp')} label={tr('shell.phone.tunnelTitle')} /></b>
              <span className="ph-note">{tr('shell.phone.tunnelLine', { host: st.tunnel.host })}</span>
              {st.tunnel.enabled && (
                <span className={`ph-tunnel-st ${st.tunnel.state}`} role="status">
                  {st.tunnel.state === 'online' ? tr('shell.phone.tunnelOnline')
                    : st.tunnel.state === 'connecting' ? tr('shell.phone.tunnelConnecting')
                    : st.tunnel.state === 'error' && isEntDenyCode(st.tunnel.detail) ? tr(`shell.phone.tunnelDeny.${st.tunnel.detail}` as const)
                    : st.tunnel.state === 'error' ? tr('shell.phone.tunnelError', { detail: st.tunnel.detail || tr('shell.phone.tunnelUnknown') })
                    : tr('shell.phone.tunnelOff')}
                </span>
              )}
            </span>
          </label>

          {/* ── 隧道的三个子项：在外面绑定 / 推送 / 连接码 ────────────────
              它们都走隧道，隧道关着就没有意义 —— 是「在外面也能连」这一行的**子选项**。
              2026-11-19（设置页整理，契约 15d「多级开关」）：原来和父行平级、同缩进，看不出谁管谁；
              现在收进父行下面一块内缩的子卡（.ui-card--sub），父开关打开才展开（行内展开动效），关着不占地方。
              每个子项「经谁、谁能看到什么」的那一行仍写在它自己的开关旁边（打开之前看得见）。 */}
          <MotionDisclosure open={st.tunnel.enabled} id="ph-tunnel-sub" className="ph-sub-wrap">
            {() => (
              <div className="ui-card ui-card--sub ph-sub" data-phone-sub="">
                {/* 在外面绑定（A3） */}
                <label className="ph-row ph-tunnel has-tile" data-phone-remote="">
                  <input
                    type="checkbox"
                    role="switch"
                    className="ui-switch"
                    checked={st.remotePair}
                    disabled={busy || !st.remoteAvailable}
                    onChange={(e) => void run(() => window.api.phone.setRemotePair(e.target.checked))}
                  />
                  <span className="ui-tile" aria-hidden="true"><PlugIcon size={16} /></span>
                  <span className="ph-row-b">
                    <b>{tr('shell.phone.remoteTitle')}{st.remoteAvailable && <HelpTip text={tr('shell.phone.remoteNote')} label={tr('shell.phone.remoteTitle')} />}</b>
                    {/* 没登录时开关灰着，「为什么」是状态，照旧常驻；能用时说明进「?」 */}
                    {!st.remoteAvailable && <span className="ph-note">{tr('shell.phone.remoteNeedsAccount')}</span>}
                  </span>
                </label>

                {/* 向手机推送提醒（2026-10-21）：**经谁、谁能看到什么写在开关旁边**（同隧道那一行的纪律）；服务器还不支持时直说收不到 */}
                <label className="ph-row ph-tunnel has-tile" data-phone-push="">
                  <input
                    type="checkbox"
                    role="switch"
                    className="ui-switch"
                    checked={st.push.enabled}
                    disabled={busy}
                    onChange={(e) => void run(() => window.api.phone.setPush(e.target.checked))}
                  />
                  <span className="ui-tile" aria-hidden="true"><BellIcon size={16} /></span>
                  <span className="ph-row-b">
                    <b>{tr('shell.phone.pushTitle')}<HelpTip text={tr('shell.phone.pushHelp')} label={tr('shell.phone.pushTitle')} /></b>
                    <span className="ph-note">{tr('shell.phone.pushLine')}</span>
                    {st.push.enabled && st.push.ready === 'server-old' && <span className="ph-note">{tr('shell.phone.pushServerOld')}</span>}
                  </span>
                </label>

                {/* 手机连接码：设了之后同账号的新手机输入它就能绑定，免在电脑上点允许 */}
                <PhonePinSection />
              </div>
            )}
          </MotionDisclosure>

          {/* ── 已配对的设备 ───────────────────────────────────── */}
          <div className="ph-devs">
            <div className="ph-devs-t">{tr('shell.phone.devicesTitle')}</div>
            {st.devices.length === 0 ? (
              // 空状态带图标并直接给下一步（2026-11-02）
              <div className="ph-note ph-empty"><PhoneIcon size={14} aria-hidden="true" />{tr('shell.phone.devicesEmpty')}</div>
            ) : (
              st.devices.map((d) => (
                <div className="ph-dev" key={d.id}>
                  <span className="ph-dev-n">{d.name}</span>
                  <span className="ph-dev-w">
                    {d.lastSeenAt > d.pairedAt ? tr('shell.phone.lastSeen', { when: when(tr, d.lastSeenAt) }) : tr('shell.phone.neverSeen')}
                    {st.push?.devices.includes(d.id) && <span data-phone-push-dev=""> · {tr('shell.phone.pushOnDevice')}</span>}
                  </span>
                  <button
                    className="ph-kick ui-btn ui-btn--icon ui-btn--sm"
                    data-tip={tr('shell.phone.kickTip')}
                    disabled={busy}
                    onClick={() => void run(() => window.api.phone.revoke(d.id))}
                  >
                    <TrashIcon size={12} />
                  </button>
                </div>
              ))
            )}
          </div>

          {/* ── 留痕。**放开写操作的前提，不是装饰** ──────────────
              没有它，出问题时你没有任何依据。所以它不折叠、不藏在二级页面。 */}
          <div className="ph-devs">
            <div className="ph-devs-t">
              {tr('shell.phone.auditTitle')}
              <HelpTip text={tr('shell.phone.auditHelp')} label={tr('shell.phone.auditTitle')} />
              {st.audit.length > 0 && (
                <button
                  className="ph-link"
                  disabled={busy}
                  onClick={() => void run(() => window.api.phone.clearAudit())}
                >
                  {tr('shell.phone.clear')}
                </button>
              )}
            </div>
            {st.audit.length === 0 ? (
              <div className="ph-note">{tr('shell.phone.auditEmpty')}</div>
            ) : (
              <div className="ph-audit">
                {st.audit.map((a, i) => (
                  <div className="ph-log" key={i}>
                    <span className="ph-log-t">{clock(a.at)}</span>
                    <span className="ph-log-d">{a.deviceName}</span>
                    <span className={`ph-log-x${a.outcome ? ' ' + a.outcome : ''}`}>{auditDetail(a, tr)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ── 现在能做什么、不能做什么。**不能省** ────────────────
              这一版只读、只在局域网、明文 HTTP。用户有权在打开之前知道
              自己的数据这一刻走的是什么线路。 */}
          {/* 2026-11-02：四条改成「勾 / 叉 + 一句话」，括号里的补充进标题旁的「?」；明文 HTTP 那句是线路披露，留一行 */}
          <div className="ph-scope">
            <b>{tr('shell.phone.scopeTitle')}<HelpTip text={tr('shell.phone.scopeHelp')} label={tr('shell.phone.scopeTitle')} /></b>
            <ul className="ph-can">
              {(['scope1', 'scope2', 'scope3'] as const).map((k) => (
                <li key={k}><CheckIcon size={12} />{tr(`shell.phone.${k}` as const)}</li>
              ))}
              <li className="no"><CloseIcon size={12} />{tr('shell.phone.scope4')}</li>
            </ul>
            <div className="ph-note">{tr('shell.phone.scopeNote')}</div>
          </div>
        </>
      )}
    </div>
  )
}

/** 留痕的时刻。**到分钟就够** —— 这一列是给人扫一眼的，不是审计日志 */
function clock(t: number): string {
  const d = new Date(t)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 「3 分钟前」这种。**只到天** —— 再精确没有意义，这一列是给人扫一眼判断
 *  「这台手机还在用吗」的，不是审计日志。 */
function when(tr: T, t: number): string {
  const s = Math.max(0, Math.floor((Date.now() - t) / 1000))
  if (s < 60) return tr('shell.phone.when.now')
  if (s < 3600) return tr('shell.phone.when.min', { n: Math.floor(s / 60) })
  if (s < 86400) return tr('shell.phone.when.hour', { n: Math.floor(s / 3600) })
  return tr('shell.phone.when.day', { n: Math.floor(s / 86400) })
}
