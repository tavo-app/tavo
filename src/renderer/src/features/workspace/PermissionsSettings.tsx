import { useEffect, useRef, useState } from 'react'
import { useT, getLang } from '../../i18n.ts'
import { SettingGroup } from './SettingGroup'
import { SettingFold } from './SettingFold'
import { SettingLinkRow } from './SettingLinkRow'
import { settingsPage, type SettingsPageKey } from './settingsNavigation'
import { HelpTip } from '../../ui/HelpTip'
import { Switch } from '../../ui/Switch'
import { Segmented, type SegmentedOption } from '../../ui/Segmented'
import { OptionTiles } from '../../ui/OptionTiles'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { LockIcon } from '../../ui/Icons'
import { SemanticIcon } from '../../ui/SemanticIcons'
import { useStore } from '../../store'
import {
  PERMISSION_TIERS,
  TIER_ORDER,
  diffValues,
  loosenedKeys,
  tierOf,
  type OmpApproval,
  type PermissionTier,
  type PermissionValues,
  type SandboxLevel
} from '../../../../shared/permissionTiers'
import { permissionTierTile } from './permissionTierTile'
import './permissionsSettings.css'

// Window 接口上的类型、不写 `typeof window`（composite 工程干净缓存下报 TS4081，见 prefsLive.ts 同一行）
type PrefsState = Awaited<ReturnType<Window['api']['prefs']['get']>>

interface Opt<V> { value: V; text: string; risky?: boolean }

/** 危险取值在分段钮里带一枚警示图标（色只给 icon，钮本身不染色） */
function segOpts<V extends string | boolean>(opts: Opt<V>[]): SegmentedOption<V>[] {
  return opts.map((o) => ({ value: o.value, label: o.text, icon: o.risky ? <SemanticIcon kind="warning" size={12} /> : undefined }))
}

export function PermissionsSettings({ prefs, onPrefs, onTelemetry, onGo }: {
  prefs: PrefsState
  /** 应用后主进程回来的整份偏好：交给设置页的 setPrefs（它会 publishPrefs，启动页的默认沙箱跟着变） */
  onPrefs: (p: PrefsState) => void
  onTelemetry: (on: boolean) => void
  onGo: (tab: SettingsPageKey) => void
}): JSX.Element {
  const tr = useT()
  const requestConfirm = useStore((s) => s.requestConfirm)
  /** 已生效的三项；null = 还没读回来（不拿任何一档当占位，免得先闪一下错的档位） */
  const [applied, setApplied] = useState<PermissionValues | null>(null)
  const [draft, setDraft] = useState<PermissionValues | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [spendSet, setSpendSet] = useState<boolean | null>(null)
  const [phoneOut, setPhoneOut] = useState<boolean | null>(null)
  const [acpListed, setAcpListed] = useState(false)
  /** 「调整细节」开没开。null = 已生效的取值还没读回来。读回来的那一刻定一次默认（自定义才展开），之后只听用户的 ——
   *  不能每次渲染都按「当前是不是自定义」重算：在细节里把三项调回某一档再点「应用」，正在看的展开区会自己收起来 */
  const [detailsOpen, setDetailsOpen] = useState<boolean | null>(null)
  const tiersRef = useRef<HTMLDivElement>(null)
  /** 用户刚点过应用栏里的按钮（应用 / 还原）：栏消失时要把焦点接住，见 showBar 后面那个 effect */
  const barUsed = useRef(false)

  useEffect(() => {
    let alive = true
    window.api.prefs.getPermissions().then(
      (v) => { if (alive) { setApplied(v); setDraft(v); setDetailsOpen((cur) => cur ?? tierOf(v) === null) } },
      () => { if (alive) setLoadFailed(true) }
    )
    // 两个只读状态：读不到就不显示状态，只留「前往」
    window.api.spendAuth.status().then((s) => { if (alive) setSpendSet(typeof s?.configured === 'boolean' ? s.configured : null) }, () => {})
    window.api.phone.status().then((s) => { if (alive) setPhoneOut(typeof s?.tunnel?.enabled === 'boolean' ? s.tunnel.enabled : null) }, () => {})
    // 列表里有没有新接的 agent：只认能力位 acp；读不到当没有
    window.api.agentChat.listClis().then((clis) => { if (alive) setAcpListed(clis.some((c) => !!c.acp)) }, () => {})
    return () => { alive = false }
  }, [])

  const tierName = (t: PermissionTier | null): string => (t ? tr(`settings.perm.tier.${t}` as const) : tr('settings.perm.tier.custom'))
  const sandboxOpts: Opt<SandboxLevel>[] = [
    { value: 'read-only', text: tr('chat.sandbox.readOnly') },
    { value: 'workspace-write', text: tr('chat.sandbox.write') },
    { value: 'danger-full-access', text: tr('chat.sandbox.full'), risky: true }
  ]
  const ompOpts: Opt<OmpApproval>[] = [
    { value: 'always-ask', text: tr('settings.ai.ompAlways') },
    { value: 'write', text: tr('settings.ai.ompWrite') },
    { value: 'yolo', text: tr('settings.ai.ompYolo'), risky: true }
  ]
  const quotaOpts: Opt<boolean>[] = [
    { value: false, text: tr('settings.perm.off') },
    { value: true, text: tr('settings.perm.on') }
  ]
  const textOf = <V,>(opts: Opt<V>[], v: V): string => opts.find((o) => o.value === v)?.text ?? String(v)

  const changed = applied && draft ? diffValues(applied, draft) : []
  const dirty = changed.length > 0
  const draftTier = draft ? tierOf(draft) : null
  const appliedTier = applied ? tierOf(applied) : null
  const locked = !draft || busy
  // 当前已是自定义（没有哪张档位卡亮着）→ 读回来时默认展开（见 detailsOpen 的注释），否则看不出现在是什么
  const foldOpen = detailsOpen === true

  const pick = <K extends keyof PermissionValues>(k: K, v: PermissionValues[K]): void => {
    setSaveFailed(false)
    setDraft((cur) => (cur ? { ...cur, [k]: v } : cur))
  }

  const commit = async (v: PermissionValues): Promise<void> => {
    setBusy(true)
    setSaveFailed(false)
    try {
      const r = await window.api.prefs.applyPermissions(v)
      onPrefs(r.prefs)
      setApplied(r.values)
      setDraft(r.values)
    } catch {
      setSaveFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const apply = (): void => {
    if (!applied || !draft || !dirty || busy) return
    barUsed.current = true
    const v = draft
    const loose = loosenedKeys(applied, v)
    if (!loose.length) return void commit(v)
    // 和以前设置里点「完全放开」同一道确认：danger = 回车不确认、默认聚焦「取消」
    const onlySandbox = loose.length === 1 && loose[0] === 'sandbox'
    requestConfirm({
      message: tr(loose.length === 2 ? 'settings.perm.openConfirm' : onlySandbox ? 'settings.firstRun.fullConfirm' : 'settings.perm.yoloConfirm'),
      confirmLabel: tr(onlySandbox ? 'settings.firstRun.fullConfirmOk' : 'settings.perm.looseOk'),
      danger: true,
      onConfirm: () => void commit(v)
    })
  }

  // 应用栏：只在「有话要说」时出现（读取中 / 读取失败 / 保存失败 / 有改动 / 正在写盘）。没改动时当前档位由亮着的那张卡表达
  const barText = !applied || !draft
    ? (loadFailed ? tr('settings.perm.loadFailed') : tr('settings.perm.loading'))
    : saveFailed ? tr('settings.firstRun.saveFailed')
    : !dirty ? tr('settings.perm.current', { tier: tierName(appliedTier) })
    : draftTier ? tr('settings.perm.willSwitch', { tier: tierName(draftTier), n: changed.length })
    : tr('settings.perm.willCustom', { n: changed.length })
  const showBar = !applied || !draft || saveFailed || dirty || busy

  // 应用成功 / 还原之后没有改动了，应用栏整条消失 —— 键盘焦点原来在栏里的按钮上的话会掉到页面顶。
  // 等这一轮渲染（和可能的危险确认框收起）落定后，焦点确实没着落了才接：挪到选中的那张档位瓷片（读屏会念「放开，单选按钮，已选中」），
  // 自定义时挪到「调整细节」。只在用户刚用过栏里的按钮时接（barUsed）：页面刚打开、读取完成那次栏也会消失，那时不能抢焦点。
  // 找的是瓷片里的 role=radio（组件不转发引用，所以靠外壳 div.perm-tiers 往里、往上找）。
  // **不写进 commit 的 try 里**：那里出任何异常都会被当成「保存失败」报出来（globalSendConfigConsumers.test 钉着 commit 的事件序列）。
  const barShown = useRef(showBar)
  useEffect(() => {
    const was = barShown.current
    barShown.current = showBar
    if (!was || showBar || !barUsed.current) return
    barUsed.current = false
    let second = 0
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body) return
      const to = tiersRef.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]:not(:disabled)')
        ?? tiersRef.current?.parentElement?.querySelector<HTMLElement>('[data-fold="perm-details"] .cset-fold-tg')
      to?.focus()
    }) })
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second) }
  }, [showBar])

  /** 改过的行在标题旁标出「原：…」，一眼看清这次会动哪几项 */
  const wasText: Record<keyof PermissionValues, string> = applied
    ? { sandbox: textOf(sandboxOpts, applied.sandbox), ompApproval: textOf(ompOpts, applied.ompApproval), quota: textOf(quotaOpts, applied.quota) }
    : { sandbox: '', ompApproval: '', quota: '' }
  const was = (k: keyof PermissionValues): JSX.Element | null =>
    changed.includes(k) ? <span className="perm-was" data-perm-was={k}>{tr('settings.perm.was', { v: wasText[k] })}</span> : null

  const goLabel = (k: SettingsPageKey): string => tr('settings.perm.goTo', { page: settingsPage(k).label })
  const stateText = (on: boolean | null): string | null => (on === null ? null : tr(on ? 'settings.perm.stateOn' : 'settings.perm.stateOff'))

  // 收起时的一行摘要：三项现在各是什么（展开后由控件自己说）
  const summary = draft
    ? tr('settings.perm.summary', { sandbox: textOf(sandboxOpts, draft.sandbox), approval: textOf(ompOpts, draft.ompApproval), quota: textOf(quotaOpts, draft.quota) })
    : undefined
  // 收起时仍要常驻的两样：危险取值的风险后果（取最重的一条）；这次会新打开额度读取时的钥匙串说明
  const riskLine = !draft ? null : draft.sandbox === 'danger-full-access' ? tr('settings.firstRun.permFullRisk') : draft.ompApproval === 'yolo' ? tr('settings.ai.ompWarning') : null
  const quotaTurningOn = !!applied && !!draft && !applied.quota && draft.quota

  return (
    <>
      <SettingGroup title={tr('settings.perm.tierGroup')} help={tr('settings.perm.tierHelp')} icon={<LockIcon size={14} />}>
        {/* 外壳 div.perm-tiers 留着：挂住应用后接焦点的引用和验收脚本认的 data-perm-tiers（组件不转发引用）。
            单选组是瓷片自己画的 radiogroup，外壳不再叠一层 role="group"。
            点选只是改草稿、不写盘；manual：方向键扫一遍不该把「放开」选进草稿，空格 / 回车才选（15e） */}
        <div className="perm-tiers" ref={tiersRef} data-perm-tiers="">
          <OptionTiles
            options={TIER_ORDER.map((t) => permissionTierTile(t, t, tr))}
            value={draftTier}
            onChange={(v) => { setSaveFailed(false); setDraft({ ...PERMISSION_TIERS[v as PermissionTier] }) }}
            variant="stage"
            activation="manual"
            disabled={locked}
            ariaLabel={tr('settings.perm.tierGroup')}
          />
        </div>

        {!foldOpen && riskLine && <p className="cset-warning perm-risk" data-perm-risk=""><SemanticIcon kind="warning" size={12} />{riskLine}</p>}

        {draft && (
          <SettingFold
            label={tr('settings.fold.details')}
            summary={summary}
            // 「自定义」是状态不是摘要：展开时也要在（自定义时展开区默认开着，放进 summary 的话整页就找不到这三个字了）
            badge={draftTier === null ? <span className="ui-chip perm-custom" data-perm-custom="">{tierName(null)}</span> : undefined}
            open={foldOpen}
            onToggle={setDetailsOpen}
            hook="perm-details"
          >
            <div className="perm-row" data-perm="sandbox">
              <div className="cset-row">
                <span className="cset-rowname">
                  {tr('settings.firstRun.permTitle')}
                  <span className="cset-badge ui-chip">{tr('settings.perm.onlyCodex')}</span>
                  <HelpTip text={tr('settings.perm.sandboxHelp')} label={tr('settings.firstRun.permTitle')} />
                  {was('sandbox')}
                </span>
                <Segmented selectionMotion label={tr('settings.firstRun.permTitle')} value={draft.sandbox} options={segOpts(sandboxOpts)} disabled={locked} onPick={(v) => pick('sandbox', v)} />
              </div>
              {draft.sandbox === 'danger-full-access' && <p className="cset-warning"><SemanticIcon kind="warning" size={12} />{tr('settings.firstRun.permFullRisk')}</p>}
            </div>

            <div className="perm-row" data-perm="ompApproval">
              <div className="cset-row">
                <span className="cset-rowname">
                  {tr('settings.ai.ompApproval')}
                  <span className="cset-badge ui-chip">{tr('settings.ai.ompBadge')}</span>
                  <HelpTip text={tr('settings.ai.ompHelp')} label={tr('settings.ai.ompApproval')} />
                  {was('ompApproval')}
                </span>
                <Segmented selectionMotion label={tr('settings.ai.ompApproval')} value={draft.ompApproval} options={segOpts(ompOpts)} disabled={locked} onPick={(v) => pick('ompApproval', v)} />
              </div>
              {draft.ompApproval === 'yolo' && <p className="cset-warning"><SemanticIcon kind="warning" size={12} />{tr('settings.ai.ompWarning')}</p>}
            </div>

            <div className="perm-row" data-perm="quota">
              <label className="cset-row">
                <Switch data-value={String(draft.quota)} aria-label={tr('settings.firstRun.quotaOn')} checked={draft.quota} disabled={locked} onChange={(e) => pick('quota', e.target.checked)} />
                <span className="cset-rowname">
                  {tr('settings.firstRun.quotaOn')}
                  <span className="cset-badge ui-chip">{tr('settings.perm.onlyClaude')}</span>
                  <HelpTip text={tr('settings.ai.quotaApiHelp')} label={tr('settings.firstRun.quotaOn')} />
                  {was('quota')}
                </span>
              </label>
              <div className="cset-sub">{tr('settings.ai.quotaApiLine')}</div>
            </div>
          </SettingFold>
        )}

        {/* 细节收着、而这次改动会新打开额度读取：钥匙串那一句必须在点「应用」之前看得见（同上 D2） */}
        {!foldOpen && quotaTurningOn && <div className="cset-sub perm-quota-line" data-perm-quota-line="">{tr('settings.ai.quotaApiLine')}</div>}

        {showBar && (
          <div className="perm-bar">
            <span className="perm-bar-msg" role="status" data-perm-msg="">{barText}</span>
            <span className="perm-bar-acts">
              <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-perm-reset="" disabled={!dirty || busy} onClick={() => { barUsed.current = true; setSaveFailed(false); setDraft(applied) }}>
                {tr('settings.perm.reset')}
              </button>
              <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" data-perm-apply="" disabled={!dirty || busy} onClick={apply}>
                {/* 没改动时只是灰着的「应用」：别让当前已是自定义的人看见一个灰的「存为自定义」 */}
                {busy ? tr('settings.busy') : !dirty ? tr('settings.perm.applyIdle') : draftTier ? tr('settings.perm.apply', { tier: tierName(draftTier) }) : tr('settings.perm.applyCustom')}
              </button>
            </span>
          </div>
        )}
      </SettingGroup>

      <SettingGroup title={tr('settings.perm.indepGroup')} help={tr('settings.perm.indepHelp')}>
        {/* Claude Code 的审批（首启 B 期任务 7）：不随档位变、这里也没有开关 —— 15d 的只读行（名字 + 只读值 + 「?」）。
            设置页没有会话上下文，只说通用的话；某段对话里 Claude 实际是什么模式，由审批卡那一行按真值说 */}
        <SettingLinkRow data-perm-ext="claude" name={tr('settings.perm.claudeRow')} help={tr('settings.perm.claudeHelp')} state={tr('settings.perm.claudeValue')} />
        {/* 新接的 agent（P2c-2 任务 11）：三档管不到它们，这里如实说。同一种只读行；列表比页面晚到，带高度过渡出来；没有时连空壳都不留 */}
        <MotionDisclosure open={acpListed} id="perm-acp">
          <SettingLinkRow data-perm-ext="acp" name={tr('settings.perm.acpRow')} help={tr('settings.perm.acpHelp')} state={tr('settings.perm.claudeValue')} />
        </MotionDisclosure>
        {/* 匿名统计的开关只在这里（2026-11-18 从「隐私与扩展」搬来，那边留一行指路）。新装默认开，用户自己关才关 */}
        <label className="cset-row">
          <Switch data-setting="telemetry" checked={prefs.telemetry} onChange={(e) => onTelemetry(e.target.checked)} />
          <span className="cset-rowname">
            {tr('settings.privacy.telemetrySend')}
            <HelpTip text={tr('settings.privacy.collected') + '\n' + tr('settings.privacy.notCollected')} label={tr('settings.privacy.telemetrySend')} />
          </span>
        </label>
        {/* 同意前必须看到的那一句常驻（同上 D2） */}
        <div className="cset-sub">
          {tr('settings.privacy.telemetryLine')}{' '}
          <a
            className="cset-link"
            href="#"
            onClick={(e) => {
              e.preventDefault()
              void window.api.shell.openExternal(`https://eas.biily.top/${getLang() === 'en' ? 'en/' : ''}privacy.html`)
            }}
          >
            {tr('settings.privacy.full')}
          </a>
        </div>
        <SettingLinkRow
          data-perm-ext="spend"
          name={tr('settings.perm.spend')}
          badge={<span className="cset-badge ui-chip">{tr('settings.perm.hardGate')}</span>}
          help={tr('settings.perm.spendHelp')}
          state={spendSet === null ? null : tr(spendSet ? 'settings.perm.spendOn' : 'settings.perm.spendOff')}
          action={goLabel('privacy')}
          onGo={() => onGo('privacy')}
        />
        <SettingLinkRow data-perm-ext="phone" name={tr('settings.perm.phone')} help={tr('settings.perm.phoneHelp')} state={stateText(phoneOut)} action={goLabel('phone')} onGo={() => onGo('phone')} />
        <SettingLinkRow data-perm-ext="cloud" name={tr('settings.perm.cloud')} help={tr('settings.perm.cloudHelp')} state={tr('settings.perm.cloudState')} action={goLabel('cloud')} onGo={() => onGo('cloud')} />
        {/* 知识库 / 定时任务的权限各有自己的判定，这里连入口都没有、只说在哪改：参考信息，收进展开区（原来单占一组） */}
        <SettingFold label={tr('settings.perm.elsewhereGroup')} help={tr('settings.perm.elsewhereHelp')} hook="perm-elsewhere">
          <SettingLinkRow data-perm-ext="wiki" name={tr('settings.perm.wiki')} state={tr('settings.perm.wikiWhere')} />
          <SettingLinkRow data-perm-ext="schedule" name={tr('settings.perm.schedule')} state={tr('settings.perm.scheduleWhere')} />
        </SettingFold>
      </SettingGroup>
    </>
  )
}
