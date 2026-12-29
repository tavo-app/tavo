import { RuntimeSettingsPage } from './RuntimeSettingsPage'
import { CloudMachinesSettings } from './CloudMachinesSettings'
import { SettingGroup } from './SettingGroup'
import { AboutPanel } from './AboutPanel'
// 标题栏最右的设置入口 + 灯箱面板。
//
// 这里收拢那些「偶尔改一次、改完就忘」的东西：主题、提示音。
//
// 位置换过一次：先放在画布右上角，结果和右侧抽屉头部的「添加项目」按钮
// 叠在了一起。标题栏最右是这类全局设置的常规去处，两种视图模式下都在。
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { shownVersion } from '../../ui/shownVersion.ts'
import { useT, useLang } from '../../i18n.ts'
import type { T } from '../../../../shared/i18n/index.ts'
import { ThemeTiles } from './ThemeTiles'
import { ChatSizePicker } from './ChatSizePicker'
import { CardSizePicker } from './CardSizePicker'
import { QuotaModePicker } from './QuotaModePicker'
import { AvCursorRow } from './AvCursorRow'
import { createPortal } from 'react-dom'
import { PhonePanel } from '../phone/PhonePanel'
import { AccountPanel } from '../account/AccountPanel'
import { FootprintPanel } from './FootprintPanel'
import { GpuPanel } from './GpuPanel'
import { AiAssistantsSettings } from './AiAssistantsSettings'
import { CliUpdatesPanel } from './CliUpdatesPanel'
import { McpBody } from './McpIndicator'
import { BuiltinCapabilitiesSettings } from './BuiltinCapabilitiesSettings'
import { BuiltinCapabilitiesCard } from './BuiltinCapabilitiesCard'
import { SpendAuthSettings } from './SpendAuthSettings'
import { ImproveSettings } from '../improve/ImproveSettings'
import { PermissionsSettings } from './PermissionsSettings'
import { useStore } from '../../store'
import { publishPrefs } from '../../prefsLive'
import { LimitField } from './LimitField'
import { DEFAULT_LIMIT_PREFS, LIMIT_RANGES, type LimitPrefs } from '../../../../shared/autoContinueLimits'
import {
  SHORTCUTS,
  formatKeys,
  shortcutLabel,
  shortcutNote,
  shortcutGroup,
  resolveShortcuts,
  recordKeys,
  keysRejectReason,
  findConflicts
} from '../../../../shared/shortcuts'
import { BellIcon, ChipIcon, FileIcon, GaugeIcon, MessageIcon } from '../../ui/Icons'
import { HelpTip } from '../../ui/HelpTip'
import { Switch } from '../../ui/Switch'
import { SettingFold } from './SettingFold'
import { SettingLinkRow } from './SettingLinkRow'
import { AccountsSettings } from '../accounts/AccountsSettings'
import {
  getVoiceMode,
  getVolume,
  isSoundEnabled,
  previewCue,
  setSoundEnabled,
  setVolume
} from '../notify/sound'
import './workspace.css'
import './settingsHierarchy.css'
import { SETTINGS_GROUPS, settingsGroupLabel, findSettingsPages, settingsPage, type SettingsPageKey } from './settingsNavigation'
import { SoundSettings } from './SoundSettings'
import { SoundSetTiles } from './SoundSetTiles'
import { useSettingsEsc } from './useSettingsEsc.ts'
import { PopExit } from '../../ui/PopExit'
import { PRODUCT_NAME } from '../../../../shared/brand.ts'

/** 跟 window.api.prefs 的返回值保持同一个类型来源（preload/index.ts 的 PrefsSnapshot），
 *  不在这再手抄一份形状——那样迟早跟主进程的 Prefs 字段脱节 */
type PrefsState = Awaited<ReturnType<typeof window.api.prefs.get>>

/** 快捷键分区的数据全部来自注册表（src/shared/shortcuts.ts）——
 *  这里不重复列一遍键，否则又是一处会跟代码脱节的手抄。
 *  分组顺序按注册表里第一次出现的先后，不另排。 */
function groupsOf(defs: typeof SHORTCUTS): { group: string; items: typeof SHORTCUTS }[] {
  return [...new Set(defs.map((k) => k.group))].map((group) => ({
    group,
    items: defs.filter((k) => k.group === group)
  }))
}

/** 作用域要显示出来：注册表里有 ⌘T，但它现在只在分屏视图生效 ——
 *  用户在画布下按不出来又在设置里看得见，不说明白就是在骗人。 */
function scopeLabel(tr: T, scope: string): string {
  switch (scope) {
    case 'global': return tr('settings.scope.global')
    case 'split': return tr('settings.scope.split')
    case 'canvas': return tr('settings.scope.canvas')
    case 'board': return tr('settings.scope.board')
    default: return scope
  }
}

/** 设置的分区（数量以下面这个数组为准，别在注释里写死 —— 早先写「六个」，
 *  加到第七个之后就一直在骗人）。原来全堆在一个滚动框里，翻到「隐私」要滚过主题、
 *  AI、提示音、更新、画板 —— 找一个开关比想起它叫什么还费劲。改成左侧标签页。 */
type TabKey = SettingsPageKey
/** 设置 · 隐私里的一行「崩溃记录」：名字 + 条数（只读状态）+ 右边两个小按钮。报告只存在本机，从不自动上传。
 *  2026-11-19：原来单占一组（组标题「崩溃记录」+ 卡片里一行「本机没有记录」），现在是「数据与记录」组里的一行 —— 一个开关 / 一行状态不单开一组。 */
function CrashRecordsRow(): JSX.Element {
  const tr = useT()
  // null = 还没查回来：先不显示「没有记录」，免得闪一下错的文案
  const [n, setN] = useState<number | null>(null)
  useEffect(() => { void window.api.crash.count().then(setN).catch(() => setN(0)) }, [])
  return (
    <div className="cset-row cset-linkrow" data-setting="crash-records">
      <span className="cset-rowname">{tr('settings.crash.row')}</span>
      <span className="cset-rowstate" data-crash-count="">{n === null ? '' : n > 0 ? tr('settings.crash.rowCount', { n }) : tr('settings.crash.rowNone')}</span>
      <button type="button" className="cset-btn ui-btn ui-btn--sm" onClick={() => void window.api.crash.reveal()}>{tr('settings.crash.reveal')}</button>
      {n !== null && n > 0 && <button type="button" className="cset-btn ui-btn ui-btn--sm" onClick={() => void window.api.crash.clear().then(() => setN(0))}>{tr('settings.crash.clear')}</button>}
    </div>
  )
}

// 按页面 key 对应，不按下标：以前是数组按顺序对，2026-10-05 插进「空间」时少配一个，
// 后面八个页面的图标全错开一位（空间显示成喇叭、账号显示成刷新）。Record 漏键 typecheck 直接报错。
const SETTINGS_ICON_PATHS: Record<SettingsPageKey, string> = {
 theme: 'M4 4h16v16H4z M4 9h16 M9 9v11',
 board: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z',
 // 两张叠放的画布：每个空间是一整张画布
 spaces: 'M3 8h13v12H3z M8 8V4h13v12h-5',
 sound: 'M9 5L5 9H2v6h3l4 4z M14 8q6 4 0 8',
 keys: 'M3 6h18v12H3z M6 10h1m3 0h1m3 0h1m3 0h1M7 14h10',
 ai: 'M8 4h8v3h4v12H4V7h4z M8 11h1m6 0h1M9 15h6',
 cloud: 'M7 18a5 5 0 0 1-1-9.9A6 6 0 0 1 17.6 7a5.5 5.5 0 0 1 .9 11H7Z',
 mcp: 'M8 3v6m8-6v6M5 9h14v3a7 7 0 01-14 0zM12 19v3',
 phone: 'M7 2h10v20H7z M11 18h2',
 account: 'M12 4a4 4 0 100 8 4 4 0 000-8z M4 21a8 8 0 0116 0',
 update: 'M4 10a8 8 0 0114-5l2 3M20 3v5h-5M20 14a8 8 0 01-14 5l-2-3M4 21v-5h5',
 runtime: 'M4 15a8 8 0 0116 0 M12 15l4-4 M4 19h16',
 perf: 'M3 16l5-7 4 4 4-9 5 7',
 // 一把锁：档位决定 AI 能动多少
 permissions: 'M6 11h12v9H6z M8 11V8a4 4 0 018 0v3 M12 15v2',
 privacy: 'M12 2l8 4v7c0 4-8 9-8 9s-8-5-8-9V6z M9 11l2 2 4-4',
 about: 'M12 3a9 9 0 100 18 9 9 0 000-18z M12 11v6 M12 7.5v.5'
}
/** trigger=false：标题栏不再单独摆「设置」按钮（2026-10-03 收进右上角头像菜单），面板照常常驻，菜单发 eas:open-settings 打开 */
const LIMIT_FIELDS: { key: keyof LimitPrefs }[] = [{ key: 'rounds' }, { key: 'minutes' }, { key: 'tokensWan' }, { key: 'requests' }, { key: 'noProgress' }]

export function SettingsPanel({ trigger = true }: { trigger?: boolean } = {}): JSX.Element {
  const [open, setOpen] = useState(false)
  // 每次打开都回到「主题」。设置不是工作面板，记住上次停在哪反而让人找不着北 ——
  // 打开发现停在「隐私」，会以为自己点错了地方。
  const [tab, setTab] = useState<TabKey>('theme')
  const [search, setSearch] = useState('')
  const paneRef = useRef<HTMLDivElement>(null)
  const page = settingsPage(tab)
  const matches = findSettingsPages(search)
  useEffect(() => { paneRef.current?.scrollTo(0, 0) }, [tab])
  const isMac = window.api.platform === 'darwin'
  const shortcutOverrides = useStore((s) => s.shortcutOverrides)
  const setShortcutOverride = useStore((s) => s.setShortcutOverride)
  /** 正在录哪一条的新键位。null = 没在录 */
  const [recording, setRecording] = useState<string | null>(null)
  /** 上一次录制被拒的理由，显示在那一行下面 */
  const [keyError, setKeyError] = useState<string | null>(null)
  const lang = useLang()
  const shortcutDefs = resolveShortcuts(SHORTCUTS, shortcutOverrides)
  const keyGroups = groupsOf(shortcutDefs)
  const chatSize = useStore((s) => s.chatSize)
  const setChatSize = useStore((s) => s.setChatSize)
  // 音效设置存在 localStorage（不进 store：它不影响任何渲染逻辑，
  // 只有这个面板和播放器读它，放进全局状态是徒增一份要同步的副本）
  const [soundOn, setSoundOn] = useState(isSoundEnabled)
  const [vol, setVol] = useState(getVolume)
  // 更新检查、匿名统计、画板行为这几个开关存在**主进程**（见 main/prefs.ts）：
  // 有的在窗口出现之前就要生效，有的要主进程独立维护状态，放渲染层的 localStorage 来不及
  // 读回来之前的占位按收紧项摆（与 main/prefs.ts 的 DEFAULTS 一致），免得先闪一下「已开启」
  const [prefsRaw, setPrefsRaw] = useState<PrefsState>({
    chatCards: true,
    continueHint: true,
    rulesSyncProject: true,
    rulesSyncGlobal: true,
    autoContinueLimits: { rounds: 15, minutes: 180, tokensWan: 200, requests: 400, noProgress: 2 },
    autoUpdateCheck: true,
    telemetry: false,
    island: true,
    focusGuard: false,
    startupIntro: true,
    focusMode: false,
    recentDocsOnly: false,
    lang: 'system',
    chatPermission: 'guarded',
    quotaApiConsent: false,
    perfTier: 'auto'
  })
  const prefs = prefsRaw
  const [prefsReady, setPrefsReady] = useState(false)
  const [chatCardsSaving, setChatCardsSaving] = useState(false)
  const [chatCardsError, setChatCardsError] = useState(false)
  /** 设置页与首启选择页、额度条读的是同一份主进程偏好：这里写完把整份快照广播出去（prefsLive） */
  const setPrefs = (p: PrefsState): void => {
    setPrefsRaw(p)
    publishPrefs(p)
  }
  // 翻译函数叫 tr：这个组件里 `t` 已经被主题列表的循环变量占用
  const tr = useT()
  const [checking, setChecking] = useState(false)
  const [checkMsg, setCheckMsg] = useState<string | null>(null)
  // 「先问再做」开关。**现在走的是伪无头那条路**（系统提示，见 ASK_FIRST_PROMPT），
  // 不再往用户项目里装 PreToolUse hook。
  // 关掉时那段卸载逻辑**保留着**：更早的版本真的装过 hook，那些文件还在用户仓库里，
  // 这是唯一能清掉它们的入口。装过才有得卸，没装过就是一句「没有项目装过」。
  const approvalHook = useStore((s) => s.agentApprovalHook)
  const setApprovalHook = useStore((s) => s.setAgentApprovalHook)
  const [hookBusy, setHookBusy] = useState(false)
  const [hookMsg, setHookMsg] = useState<string | null>(null)

  // TAVO harness 的硬审批档位（omp 进程级的闸）2026-11-18 挪进「权限与安全」的档位（PermissionsSettings.tsx），
  // 那边经 prefs:applyPermissions 与沙箱、额度一次写盘；这里不再单独读写。

  // statusline 转发器（真实额度 + 与 /context 一致的上下文占用）
  const [slOn, setSlOn] = useState(false)
  const [slWrapped, setSlWrapped] = useState(false)
  const [slBusy, setSlBusy] = useState(false)
  const [slMsg, setSlMsg] = useState<string | null>(null)
  useEffect(() => {
    void window.api.statusline.status().then((r) => {
      setSlOn(r.installed)
      setSlWrapped(!!r.wrapped)
    })
  }, [])
  const toggleStatusline = async (on: boolean): Promise<void> => {
    setSlBusy(true)
    setSlMsg(null)
    try {
      const r = on ? await window.api.statusline.install() : await window.api.statusline.uninstall()
      if (!r.ok) {
        // 配置文件读不懂时主进程给了具体原因（已按界面语言），照它说；其余照旧
        setSlMsg(r.error ?? tr('settings.statusline.failed'))
        return
      }
      const st = await window.api.statusline.status()
      setSlOn(st.installed)
      setSlWrapped(!!st.wrapped)
      // 状态栏是 Claude Code 每次刷新时才跑的，改完要等它下一次刷新才生效
      setSlMsg(r.changed ? tr('settings.statusline.applied') : r.reason)
    } catch {
      setSlMsg(tr('settings.statusline.failed'))
    } finally {
      setSlBusy(false)
    }
  }

  const [diagLines, setDiagLines] = useState<string[] | null>(null)

  const toggleApprovalHook = async (on: boolean): Promise<void> => {
    setHookMsg(null)
    // ACK failure preserves the previous preference and never uninstalls hooks.
    try { await setApprovalHook(on) } catch (error) { setHookMsg(tr(error instanceof Error && error.message === 'global-config-finish-unknown' ? 'teamTasks.send.error.configUnknown' : 'teamTasks.send.error.config')); return }
    if (on) return
    // 关：顺带清掉**旧版本**装进各项目的 PreToolUse hook。
    // 现在这条路不装 hook 了，但那些文件还躺在用户仓库里，留着照样每次拦截，
    // 而界面上再没有别的地方能卸它 —— 这是唯一的清理入口。
    const projects = useStore.getState().projects
    if (!projects.length) return
    setHookBusy(true)
    let n = 0
    for (const p of projects) {
      try {
        const r = await window.api.agentChat.hookUninstall(p.path)
        if (r?.ok) n += 1
      } catch {
        // 单个项目卸不掉不该中断整轮（可能是目录已经不在了）
      }
    }
    setHookBusy(false)
    setHookMsg(n > 0 ? tr('settings.hook.removed', { n }) : tr('settings.hook.none'))
  }

  useEffect(() => {
    if (!open) return
    setPrefsReady(false)
    void window.api.prefs.get().then((p) => { setPrefs(p); setPrefsReady(true); setChatCardsError(false) }).catch(() => setChatCardsError(true))
  }, [open])

  // 持续执行：自动继续的上限。主进程会逐项钳到合法范围再存，回来的整份快照就是最终生效值
  const setLimits = async (patch: Partial<PrefsState['autoContinueLimits']>): Promise<void> => {
    setPrefs(await window.api.prefs.set('autoContinueLimits', { ...prefs.autoContinueLimits, ...patch }))
  }

  const setPref = async (
    key: 'autoUpdateCheck' | 'startupIntro' | 'continueHint' | 'rulesSyncProject' | 'rulesSyncGlobal' | 'experimentalAgentSwitch' | 'experimentalDesktopControl' | 'chatCards' | 'telemetry' | 'clearShapesAfterSnapshot' | 'recentDocsOnly' | 'island' | 'focusGuard' | 'lang' | 'chatPermission' | 'quotaApiConsent',
    value: boolean | 'keep' | 'clear' | 'system' | 'zh' | 'en' | 'guarded' | 'full' | undefined
  ): Promise<void> => {
    // preload 的 set 是按键名泛型收窄的；这里多个键共用一个入口，值的合法性由主进程 prefs:set 逐键校验
    setPrefs(await window.api.prefs.set(key, value as never))
    // 关掉自动检查要立刻停掉轮询，不能等下次重启
    if (key === 'autoUpdateCheck') void window.api.update.reschedule()
    // 关掉统计要把已经攒着的计数丢掉——那是用户没同意上报的数据
    if (key === 'telemetry') window.api.telemetry.refresh()
  }

  const toggleChatCards = async (on: boolean): Promise<void> => {
    if (!prefsReady || chatCardsSaving) return
    setChatCardsSaving(true)
    setChatCardsError(false)
    try { await setPref('chatCards', on) }
    catch { setChatCardsError(true) }
    finally { setChatCardsSaving(false) }
  }

  const check = async (): Promise<void> => {
    setChecking(true)
    setCheckMsg(null)
    const r = await window.api.update.check()
    setChecking(false)
    if (r.lab) setCheckMsg(tr('settings.update.labDisabled'))
    else if (!r.ok) setCheckMsg(tr('settings.update.checkFailed', { error: r.error ?? '' }))
    else if (r.info) setCheckMsg(tr('settings.update.newVersion', { version: r.info.version }))
    else setCheckMsg(tr('settings.update.upToDate'))
  }

  useSettingsEsc(open, () => setOpen(false))

  // 从外部打开并直接落到某个分区。**用自定义事件而不是把状态提到 store** ——
  // 这个面板的开合是纯 UI 的一次性动作，提到全局状态里就多了一份要同步的真相，
  // 而且任何订阅了 store 的组件都会因为「有人打开了设置」白重渲染一次。
  //
  // 调用方：标题栏的 MCP 指示灯（它自己不再弹浮层，点了就跳到 AI 对话那一栏）。
  // 录制态的按键捕获。**capture 阶段**：这时候按的每一个键都属于「录制」，
  // 不能让它顺着冒泡去触发应用自己的快捷键（正在录 ⌘T 的时候不该真的开一个终端）。
  useEffect(() => {
    if (!recording) return
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setRecording(null)
        setKeyError(null)
        return
      }
      const keys = recordKeys(e, isMac)
      // null = 还只按着修饰键，等下一个键，不算录完
      if (!keys) return
      const def = shortcutDefs.find((d) => d.id === recording)
      if (!def) {
        setRecording(null)
        return
      }
      const reason = keysRejectReason(keys, def.scope, lang)
      if (reason) {
        setKeyError(reason)
        return
      }
      // 冲突按作用域判（同键不同作用域是刻意复用，见 findConflicts 的注释）
      const trial = shortcutDefs.map((d) => (d.id === recording ? { ...d, keys } : d))
      const clash = findConflicts(trial).find((c) => c.ids.includes(recording))
      if (clash) {
        const otherId = clash.ids.find((i) => i !== recording)
        const other = shortcutDefs.find((d) => d.id === otherId)
        setKeyError(tr('settings.keys.clash', { label: other ? shortcutLabel(other, lang) : (otherId ?? '') }))
        return
      }
      setShortcutOverride(recording, keys)
      setRecording(null)
      setKeyError(null)
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [recording, shortcutDefs, isMac, setShortcutOverride, tr, lang])

  useEffect(() => {
    const h = (e: Event): void => {
      // 首启**选择页**开着时不应声（F6）：面板会开在首启层底下、#root 是 inert，看得见点不着。
      // 装 AI 页不挡事件本身：那里的键盘与菜单已经挡住，而 14 个验收脚本在装 AI 页开着时派发它打开设置
      if (useStore.getState().firstRunOpen === 'choices') return
      const t = (e as CustomEvent<{ tab?: TabKey }>).detail?.tab
      setTab(settingsPage(t).key)
      setSearch('')
      setOpen(true)
    }
    window.addEventListener('eas:open-settings', h)
    return () => window.removeEventListener('eas:open-settings', h)
  }, [])
  // 「运行与资源」页里点「定位」要跳去画布，先把设置收起（runtimeLocateActions.ts 发的事件）
  useEffect(() => {
    const h = (): void => setOpen(false)
    window.addEventListener('eas:close-settings', h)
    return () => window.removeEventListener('eas:close-settings', h)
  }, [])

  return (
    <>
      {trigger && (
      <button
        className="tb-item"
        data-tip={tr('settings.title')}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => {
          setTab('theme')
          setSearch('')
          setOpen(true)
        }}
      >
        {tr('settings.title')}
      </button>
      )}

      {open &&
        createPortal(
          <PopExit><div className="cset-overlay" onMouseDown={() => setOpen(false)}>
            <div className="cset-box cset-settings" role="dialog" aria-modal="true" aria-label={tr('settings.title')} onMouseDown={(e) => e.stopPropagation()}>
              <div className="cset-body">
                <aside className="cset-sidebar">
                  <h1>{tr('settings.title')}</h1>
                  <input className="cset-search" aria-label={tr('settings.searchLabel')} placeholder={tr('settings.searchPlaceholder')} value={search} onChange={e=>setSearch(e.target.value)} />
                  <nav className="cset-tabs" aria-label={tr('settings.categoriesLabel')}>
                    {SETTINGS_GROUPS.map(group=>{
                      const items=matches.filter(t=>t.groupKey===group)
                      return items.length ? <div key={group}><div className="cset-navgroup">{settingsGroupLabel(group)}</div>{items.map(t=>
                        <button key={t.key} className={`cset-tab${tab===t.key?' on':''}`} aria-current={tab===t.key?'page':undefined} onClick={()=>{setTab(t.key);setRecording(null)}}>
                          {/* settings-help-allow: 左侧导航的页图标（SETTINGS_ICON_PATHS，按页 key 对应的一组路径） */}
                          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={SETTINGS_ICON_PATHS[t.key]}/></svg>
                          {t.label}
                        </button>)}</div> : null
                    })}
                    {/* settings-help-allow: 搜索无结果状态 */}
                    {!matches.length && <p className="cset-note">{tr('settings.noMatch')}</p>}
                  </nav>
                  <div className="cset-version"><span>{PRODUCT_NAME}</span><span>{shownVersion()}</span></div>
                </aside>
                <div className="cset-main">
                  <header className="cset-pagehead">
                    <div className="cset-crumb">{tr('settings.crumb', { group: page.group })}</div>
                    {/* 页名下面原来有一句标语（settings.nav.*.description），2026-11-02 删掉：左侧导航名已说明这页是什么；文字仍留作搜索关键词 */}
                    {/* 没有分组标题的页（快捷键）把说明挂在页名旁 */}
                    <h2>{page.label}{tab === 'keys' && <HelpTip text={tr('settings.keys.introA')} label={page.label} />}</h2>
                    <button className="cset-close ui-btn ui-btn--icon ui-btn--sm" aria-label={tr('settings.close')} onClick={()=>setOpen(false)} data-tip={tr('settings.closeTip')}>✕</button>
                  </header>
                  <div className="cset-pane" ref={paneRef} key={tab}>
              {tab === 'theme' && (
              <SettingGroup title={tr('settings.theme.group')}>
                <ThemeTiles />
              </SettingGroup>
              )}

              {/* 界面语言（2026-09-29 英文适配 P0）。放主题这一栏：同属「界面长什么样」 */}
              {tab === 'theme' && (
                <SettingGroup title={tr('settings.language.group')} help={tr('settings.language.hint')}>
                  <div className="cset-row">
                    <span className="cset-rowname">{tr('settings.language')}</span>
                    <select
                      aria-label={tr('settings.language')}
                      value={prefs.lang}
                      onChange={(e) => void setPref('lang', e.target.value as 'system' | 'zh' | 'en')}
                    >
                      <option value="system">{tr('settings.language.system')}</option>
                      <option value="zh">{tr('settings.language.zh')}</option>
                      <option value="en">{tr('settings.language.en')}</option>
                    </select>
                  </div>
                </SettingGroup>
              )}

              {/* 对话字号（2026-10-08）：小 / 中 / 大三套字号体系。放外观页：同属「界面长什么样」。
                  只放大对话里的字（倍率写在根节点 --ac-fs 上），不整体缩放 —— 理由见 shared/chatSize.ts 文件头。 */}
              {tab === 'theme' && (
                <SettingGroup title={tr('settings.chatSize.group')}>
                  <ChatSizePicker saved={chatSize} onPick={setChatSize} onReset={() => setChatSize(null)} />
                  <CardSizePicker />
                </SettingGroup>
              )}

              {/* 额度显示（2026-10-11）：常驻额度条的长相 —— 图标环（默认）/ 图标环 + 百分比 / 文字。
                  放外观页：同属「界面长什么样」。额度条本身仍在顶栏「额度」按钮里开关。 */}
              {tab === 'theme' && (
                <SettingGroup title={tr('settings.quota.group')}>
                  <QuotaModePicker />
                </SettingGroup>
              )}

              {/* 灵动岛开关。**放主题这一栏** —— 它讲的是「界面上出现什么」，
                  跟配色、字号同类，不是某个功能的行为设置。 */}
              {/* 专注模式（macOS）：被后台进程抢走前台时自动抢回。和灵动岛同一组（2026-11-19：原来两个开关各占一整组）——
                  同样讲「界面上发生什么」；功能名「专注模式」留成行上的芯片，认得出是哪个功能。 */}
              {tab === 'theme' && (
                <SettingGroup title={tr('settings.elements.group')}>
                  <label className="cset-row">
                    <Switch checked={prefs.island} onChange={(e) => void setPref('island', e.target.checked)} />
                    <span className="cset-rowname">{tr('settings.island.show')}<HelpTip text={tr('settings.island.help')} label={tr('settings.island.show')} /></span>
                  </label>
                  {/* TAVO 指针（2026-12-15）：同样讲「界面上出现什么」 */}
                  <AvCursorRow />
                  <label className="cset-row">
                    <Switch checked={prefs.startupIntro} onChange={(e) => void setPref('startupIntro', e.target.checked)} />
                    <span className="cset-rowname">{tr('settings.startupIntro.show')}<HelpTip text={tr('settings.startupIntro.help')} label={tr('settings.startupIntro.show')} /></span>
                  </label>
                  {isMac && (
                    <label className="cset-row">
                      <Switch checked={prefs.focusGuard} onChange={(e) => void setPref('focusGuard', e.target.checked)} />
                      <span className="cset-rowname">
                        {tr('settings.focus.on')}
                        <span className="cset-badge ui-chip">{tr('settings.focus.group')}</span>
                        <HelpTip text={tr('settings.focus.hint')} label={tr('settings.focus.on')} />
                      </span>
                    </label>
                  )}
                </SettingGroup>
              )}

              {tab === 'ai' && (
              <>
              <SettingGroup title={tr('settings.ai.assistants')} help={tr('settings.assistants.note')} icon={<ChipIcon size={14} />}><AiAssistantsSettings /></SettingGroup>
              {/* 账号与使用者独立成组（2026-11-19）：原来是「AI 助手」卡片里的一个小标题，和上面三行 CLI 混在一张卡里、父子关系说不清 */}
              <SettingGroup title={tr('accounts.title')} help={tr('accounts.intro')}><AccountsSettings /></SettingGroup>
              {/* 对话行为（2026-11-19 合并）：原来「协作方式」「征询卡」「持续执行」各占一组、每组只有一个开关。
                  一组三行开关；持续执行的 5 个数字上限是它那一行的子选项，收进展开区，默认不露。 */}
              <SettingGroup title={tr('settings.ai.behaviorGroup')} icon={<MessageIcon size={14} />}>
                <label className="cset-row">
                  <Switch checked={approvalHook} disabled={hookBusy} onChange={(e) => void toggleApprovalHook(e.target.checked)} />
                  <span className="cset-rowname">
                    {tr('settings.ai.askFirst')} <span className="cset-badge ui-chip">{tr('settings.ai.askFirstBadge')}</span>
                    <HelpTip text={tr('settings.ai.askFirstHelp')} label={tr('settings.ai.askFirst')} />
                  </span>
                </label>
                {hookBusy && <div className="cset-sub">{tr('settings.busy')}</div>}
                {hookMsg && <div className="cset-sub">{hookMsg}</div>}

                <label className="cset-row">
                  <Switch
                    data-setting="chat-cards"
                    aria-label={tr('settings.ai.cardsEnabled')}
                    aria-checked={prefs.chatCards}
                    checked={prefs.chatCards}
                    disabled={!prefsReady || chatCardsSaving}
                    onChange={(e) => void toggleChatCards(e.target.checked)}
                  />
                  <span className="cset-rowname">{tr('settings.ai.cardsEnabled')}<HelpTip text={tr('settings.ai.cardsHelp')} label={tr('settings.ai.cardsEnabled')} /></span>
                </label>
                {chatCardsError && <div className="cset-sub" role="alert">{tr('settings.ai.cardsError')}</div>}

                {/* 持续执行 P1：只出提示、不自动发任何东西；总开关一键关 */}
                <label className="cset-row">
                  <Switch data-setting="continue-hint" checked={prefs.continueHint} onChange={(e) => void setPref('continueHint', e.target.checked)} />
                  <span className="cset-rowname">{tr('settings.ai.continueHint')}<HelpTip text={tr('settings.ai.continueHelp')} label={tr('settings.ai.continueHint')} /></span>
                </label>
                <label className="cset-row">
                  <Switch data-setting="agent-switch" checked={prefs.experimentalAgentSwitch === true} onChange={(e) => void setPref('experimentalAgentSwitch', e.target.checked)} />
                  <span className="cset-rowname">{tr('settings.ai.agentSwitch')}<HelpTip text={tr('settings.ai.agentSwitchHelp')} label={tr('settings.ai.agentSwitch')} /></span>
                </label>
                {isMac && <label className="cset-row">
                  <Switch data-setting="desktop-control" checked={prefs.experimentalDesktopControl !== false} onChange={(e) => void setPref('experimentalDesktopControl', e.target.checked)} />
                  <span className="cset-rowname">{tr('settings.ai.desktop')}<HelpTip text={tr('settings.ai.desktopHelp')} label={tr('settings.ai.desktop')} /></span>
                </label>}
                <SettingFold
                  label={tr('settings.ai.limitsTitle')}
                  help={tr('settings.ai.limitsHelp')}
                  summary={`${prefs.autoContinueLimits.rounds} ${tr('settings.ai.limitUnit.rounds')} · ${prefs.autoContinueLimits.minutes} ${tr('settings.ai.limitUnit.minutes')}`}
                  hook="ai-limits"
                >
                  {LIMIT_FIELDS.map((f) => (
                    <LimitField
                      key={f.key}
                      id={f.key}
                      label={tr(`settings.ai.limit.${f.key}` as 'settings.ai.limit.rounds')}
                      unit={tr(`settings.ai.limitUnit.${f.key}` as 'settings.ai.limitUnit.rounds')}
                      value={prefs.autoContinueLimits[f.key]}
                      min={LIMIT_RANGES[f.key].min}
                      max={LIMIT_RANGES[f.key].max}
                      onCommit={(v) => setLimits({ [f.key]: v })}
                    />
                  ))}
                  <div className="cset-row">
                    <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-setting="limits-reset" onClick={() => void setLimits(DEFAULT_LIMIT_PREFS)}>{tr('settings.ai.limitsReset')}</button>
                  </div>
                </SettingFold>
                {/* 执行权限（新对话默认沙箱 + TAVO harness 工具审批）2026-11-18 收进「权限与安全」的档位里（PermissionsSettings.tsx），
                    这里只留一行指路 —— 不留第二个入口，同一份状态两处都能改迟早对不上。指路是一行，不单开一组（2026-11-19）。 */}
                <SettingLinkRow data-perm-moved="ai" onGo={() => setTab('permissions')} name={tr('settings.ai.permGroup')} action={tr('settings.perm.goPage')} />
              </SettingGroup>
              {/* 规范文件同级互通（2026-12-22，main/rulesSync）：两级各一个开关，互不相干 */}
              <SettingGroup title={tr('settings.rules.group')} icon={<FileIcon size={14} />}>
                <label className="cset-row">
                  <Switch data-setting="rules-sync-project" checked={prefs.rulesSyncProject} onChange={(e) => void setPref('rulesSyncProject', e.target.checked)} />
                  <span className="cset-rowname">{tr('settings.rules.project')}<HelpTip text={tr('settings.rules.projectHelp')} label={tr('settings.rules.project')} /></span>
                </label>
                <label className="cset-row">
                  <Switch data-setting="rules-sync-global" checked={prefs.rulesSyncGlobal} onChange={(e) => void setPref('rulesSyncGlobal', e.target.checked)} />
                  <span className="cset-rowname">{tr('settings.rules.global')}<HelpTip text={tr('settings.rules.globalHelp')} label={tr('settings.rules.global')} /></span>
                </label>
              </SettingGroup>

                {/* 真实额度与准确的上下文占用只在 statusline 那条通道里
                    （2026-08-18 实测：headless 事件流里五小时额度没有百分比，
                    上下文口径也和 /context 不同）。这个开关把一个转发脚本
                    **包在**用户原有 statusline 外面 —— 不替换、可一键还原。 */}
                <SettingGroup title={tr('settings.ai.quotaGroup')} icon={<GaugeIcon size={14} />}>
                <label className="cset-row">
                  <Switch checked={slOn} disabled={slBusy} onChange={(e) => void toggleStatusline(e.target.checked)} />
                  <span className="cset-rowname">
                    {tr('settings.ai.quotaRead')} <span className="cset-badge ui-chip">Claude</span>
                    <HelpTip
                      text={tr('settings.ai.quotaReadHelp') + (slOn && slWrapped ? '\n' + tr('settings.ai.quotaWrappedLine') : '')}
                      label={tr('settings.ai.quotaRead')}
                    />
                  </span>
                </label>
                {slBusy && <div className="cset-sub">{tr('settings.busy')}</div>}
                {slMsg && <div className="cset-sub">{slMsg}</div>}
                {/* 额度接口直连的显式同意（2026-10-11）：2026-11-18 收进「权限与安全」档位里的「读取并显示额度」，这里只指路。
                    与首启选择页的 ③、额度条上的「开启」仍是同一份状态（prefs.quotaApiConsent） */}
                <SettingLinkRow
                  data-perm-moved="quota"
                  onGo={() => setTab('permissions')}
                  name={tr('settings.firstRun.quotaOn')}
                  state={tr(prefs.quotaApiConsent ? 'settings.perm.stateOn' : 'settings.perm.stateOff')}
                  action={tr('settings.perm.goPage')}
                />
                </SettingGroup>
              </>
              )}

              {/* 「机器」页（2026-12-16 机器库第一期取代按项目的「云执行」页）。页签 id 仍是 'cloud'：
                  输入框旁的云图标右键等处用 eas:open-settings {tab:'cloud'} 跳过来。分组由页面自己出，不在这里套外壳。 */}
              {tab === 'cloud' && <CloudMachinesSettings />}

              {/* MCP：AI 通过它动你的画板。独立放 MCP 接入页 ——
                  它讲的是「AI 能对你做什么、做过什么」。
                  标题栏只留了一盏会闪的灯（点它跳到这里），
                  那盏灯不能一起搬走：它存在的理由就是「看得见」。 */}
              {tab === 'mcp' && (
                <>
                  <SettingGroup title={tr('settings.mcp.group')} help={tr('settings.mcp.note')}>
                    <McpBody />
                  </SettingGroup>
                  {/* 内置能力的唯一开关入口（2026-09-30 从隐私页合过来）：上「核心连接」＝随包的
                      eas-capabilities 三模块（capabilities:setModule），下「内置插件」＝ system 插件
                      （plugins:setEnabled）。两套机制不同，不合成一个列表。 */}
                  <SettingGroup title={tr('settings.coreConn.group')} help={tr('settings.coreConn.note')}>
                    <BuiltinCapabilitiesCard />
                  </SettingGroup>
                  <SettingGroup title={tr('settings.builtinCaps.group')} help={tr('settings.builtinCaps.note')}>
                    <BuiltinCapabilitiesSettings />
                  </SettingGroup>
                </>
              )}

              {tab === 'sound' && (
              <SettingGroup title={tr('settings.sound.group')} icon={<BellIcon size={14} />}>
                <label className="cset-row">
                  <Switch
                    data-setting="sound-enabled"
                    checked={soundOn}
                    onChange={(e) => {
                      setSoundOn(e.target.checked)
                      setSoundEnabled(e.target.checked)
                      // 打开的瞬间响一下，让人知道它是什么声音
                      if (e.target.checked) previewCue('done')
                    }}
                  />
                  <span className="cset-rowname">{tr('settings.sound.enable')}</span>
                </label>

                <SoundSetTiles disabled={!soundOn} />

                {/* 音量 / 语音播报 / 性格 / 逐态试听都是这个总开关的子选项（2026-11-19 收进展开区，原来全摊在一级）。
                    总开关关着时展开钮置灰并收起 —— 父项关着，子项不亮。摘要说清现在的音量与播报方式，不展开也看得见。 */}
                <SettingFold
                  label={tr('settings.fold.details')}
                  // 播报方式存在 localStorage、由里面的 SoundSettings 改：摘要传函数，收起那一下现读，不会停在旧值上
                  summary={() => `${tr('settings.sound.volume')} ${Math.round(vol * 100)}% · ${tr(`settings.voice.mode.${getVoiceMode()}` as const)}`}
                  disabled={!soundOn}
                  hook="sound-details"
                >
                  <label className="cset-row cset-range">
                    <span className="cset-rowname">{tr('settings.sound.volume')}</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(vol * 100)}
                      disabled={!soundOn}
                      onChange={(e) => {
                        const v = Number(e.target.value) / 100
                        setVol(v)
                        setVolume(v)
                      }}
                      // 松手时试听一次，不然拖滑块听不出调到多大了
                      onMouseUp={() => soundOn && previewCue('done')}
                    />
                    <span className="cset-volnum">{Math.round(vol * 100)}%</span>
                  </label>
                  <SoundSettings disabled={!soundOn} />
                </SettingFold>
              </SettingGroup>
              )}

              {tab === 'update' && (
              <>
              <SettingGroup title={PRODUCT_NAME}>
                <div className="cset-row">
                  <span className="cset-rowname">
                    {window.api.build.packaged
                      ? tr('settings.update.version', { version: shownVersion() })
                      : tr('settings.update.versionDev', { version: shownVersion() })}
                  </span>
                  <button className="cset-trybtn ui-btn" disabled={checking} onClick={() => void check()}>
                    {checking ? tr('settings.update.checking') : tr('settings.update.check')}
                  </button>
                </div>
                {checkMsg && <div className="cset-sub">{checkMsg}</div>}
                <label className="cset-row">
                  <Switch checked={prefs.autoUpdateCheck} onChange={(e) => void setPref('autoUpdateCheck', e.target.checked)} />
                  <span className="cset-rowname">{tr('settings.update.auto')}</span>
                </label>
              </SettingGroup>
              <CliUpdatesPanel />
              </>
              )}

              {tab === 'board' && (
              <SettingGroup title={tr('settings.board.group')}>
                <div className="cset-row">
                  <span className="cset-rowname">{tr('settings.board.clearAfter')}</span>
                  <select
                    value={prefs.clearShapesAfterSnapshot ?? 'ask'}
                    onChange={(e) =>
                      void setPref(
                        'clearShapesAfterSnapshot',
                        e.target.value === 'ask' ? undefined : (e.target.value as 'keep' | 'clear')
                      )
                    }
                  >
                    <option value="ask">{tr('settings.board.ask')}</option>
                    <option value="keep">{tr('settings.board.keep')}</option>
                    <option value="clear">{tr('settings.board.clear')}</option>
                  </select>
                </div>
              </SettingGroup>
              )}

              {tab === 'spaces' && (
              <SettingGroup title={tr('settings.spaces.group')} help={tr('settings.spaces.desc')}>
                <div className="cset-row">
                  <span className="cset-rowname">{tr('settings.spaces.row')}</span>
                  <button type="button" className="cset-btn ui-btn" onClick={() => { setOpen(false); useStore.getState().setSpacesManagerOpen(true) }}>{tr('settings.spaces.open')}</button>
                </div>
              </SettingGroup>
              )}

              {tab === 'phone' && <SettingGroup title={tr('settings.phone.group')}><PhonePanel /></SettingGroup>}
              {/* 账号页自己分组（已登录时是 身份 / 我的电脑 / 删除 三组，2026-11-19），这里不再替它套一层 SettingGroup */}
              {tab === 'account' && <AccountPanel />}
              {tab === 'keys' &&
                keyGroups.map((g) => (
                  <SettingGroup
                    key={g.group}
                    title={shortcutGroup(g.items[0], lang)}
                    extra={<span className="ui-chip cset-scope">{scopeLabel(tr, g.items[0].scope)}</span>}
                  >
                      {g.items.map((k) => (
                        <div className="cset-row cset-keyrow" key={k.id}>
                          <span className="cset-rowname">
                            <span>
                              {shortcutLabel(k, lang)}
                              {k.note && <HelpTip text={shortcutNote(k, lang) ?? ''} label={shortcutLabel(k, lang)} />}
                            </span>
                            {recording === k.id && keyError && (
                              <em className="cset-keyerr">{keyError}</em>
                            )}
                          </span>
                          <span className="cset-keyactions">
                            {shortcutOverrides[k.id] && recording !== k.id && (
                              <button
                                className="cset-keyreset"
                                onClick={() => setShortcutOverride(k.id, null)}
                                title={tr('settings.keys.resetTip')}
                              >
                                {tr('settings.keys.reset')}
                              </button>
                            )}
                            <button
                              className={`cset-kbd cset-kbdbtn${recording === k.id ? ' rec' : ''}`}
                              onClick={() => {
                                setKeyError(null)
                                setRecording(recording === k.id ? null : k.id)
                              }}
                            >
                              {recording === k.id ? tr('settings.keys.recording') : formatKeys(k.keys, isMac, lang)}
                            </button>
                          </span>
                        </div>
                      ))}
                  </SettingGroup>
                ))}

              {tab === 'perf' && <SettingGroup title={tr('settings.perf.gpuGroup')}><GpuPanel /></SettingGroup>}


              {/* 权限与安全（2026-11-18）：档位 + 不随档位变的项（匿名统计的开关在这里）+ 在别处管的 */}
              {tab === 'permissions' && (
                <PermissionsSettings prefs={prefs} onPrefs={setPrefs} onTelemetry={(on) => void setPref('telemetry', on)} onGo={(k) => setTab(k)} />
              )}

              {/* 数据与记录（2026-11-19 合并）：匿名使用统计的开关 2026-11-18 挪到「权限与安全」，这里只留一行指路（不留第二个入口）；
                  崩溃记录原来单占一组。两样都是「这台电脑留了什么、发出去什么」，合成一组两行 —— 指路和单行状态都不单开一组。 */}
              {tab === 'privacy' && (
              <SettingGroup title={tr('settings.privacy.dataGroup')}>
                <SettingLinkRow
                  data-perm-moved="telemetry"
                  onGo={() => setTab('permissions')}
                  name={tr('settings.privacy.telemetryGroup')}
                  state={tr(prefs.telemetry ? 'settings.perm.stateOn' : 'settings.perm.stateOff')}
                  action={tr('settings.perm.goPage')}
                />
                <ImproveSettings statsOn={prefs.telemetry} />
                <CrashRecordsRow />
              </SettingGroup>
              )}

              {tab === 'privacy' && <SettingGroup title={tr('settings.spend.group')} help={tr('settings.spend.note')}><SpendAuthSettings /></SettingGroup>}

              {/* 扩展能力：这软件在你机器上写过什么，逐个可卸。
                  **放隐私这一栏**是因为它本来就是那份「动了你什么」的总账 ——
                  FootprintPanel 自己的注释写着「这份清单同时是写隐私策略的依据」。
                  2026-08-31 从标题栏搬过来的。 */}
              {tab === 'privacy' && (
                <SettingGroup title={tr('settings.privacy.footprintGroup')} help={tr('settings.privacy.footprintNote')}>
                  {/* 内置能力的开关只在 MCP 接入页（2026-09-30），这里只指路，不留第二个入口 */}
                  <SettingLinkRow name={tr('settings.privacy.capsRow')} state={tr('settings.coreConn.group')} action={tr('settings.privacy.capsGo')} onGo={() => setTab('mcp')} />
                  <FootprintPanel mode="inline" />
                </SettingGroup>
              )}
              {tab === 'runtime' && <RuntimeSettingsPage />}
              {tab === 'about' && <AboutPanel />}
              {tab === 'perf' && (
                <SettingGroup title={tr('settings.diag.group')} help={tr('settings.diag.note')}>
                  <div className="cset-actions">
                    <button
                      className="cset-btn ui-btn"
                      onClick={() => void window.api.diag.recent().then((lines) => setDiagLines(lines.slice(-80).reverse()))}
                    >
                      {tr('settings.diag.recent')}
                    </button>
                    <button className="cset-btn ui-btn" onClick={() => void window.api.diag.showLog()}>
                      {tr('settings.diag.show')}
                    </button>
                  </div>
                  {diagLines && (
                    <pre className="cset-pre">{diagLines.length ? diagLines.join('\n') : tr('settings.diag.empty')}</pre>
                  )}
                </SettingGroup>
              )}
                  </div>
                </div>
              </div>
            </div>
          </div></PopExit>,
          document.body
        )}
    </>
  )
}
