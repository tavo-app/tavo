// 工作栏插件页的「+」：把一个插件接进这段对话——装好还没接的直接接，市场里的先装再接。个人对话与 Bot 对话共用。
// 安装走和插件市场同一条两段式：先下好、弹确认框（能动什么），点了才真装；要填密钥的，装完先出配置窗，填好才接。
import { useState } from 'react'
import type { PluginInfo, PluginRegistryEntry } from '../../../../shared/types'
import { agentDisplayName } from '../../../../shared/agentDisplayName.ts'
import { useT } from '../../i18n'
import { useRequest, useSubscription } from '../../ui/effects'
import { PlugIcon } from '../../ui/Icons'
import { Notice } from '../../ui/Notice'
import { PluginConfigurationControls } from '../canvas/PluginConfigurationControls'
import { PluginInstallDialog, type PendingInstall } from '../canvas/PluginInstallConsent'
import { missingRequiredSecrets } from '../canvas/pluginDrawerGate'
import { PluginLogo } from '../canvas/pluginLogos'
import { pluginRowState } from './pluginAttachPolicy.ts'
import { ShelfNewTab } from './ShelfNewTab'
import { dockPanelOf } from './pluginDock'
import { idlePlugins, marketPlugins } from './shelfPluginRows.ts'

export interface ShelfPluginAdd {
  cli?: string
  /** 会话已经开着（中途接）；没开着 = 开对话时一起接 */
  running: boolean
  /** 现在接不了的一句话（Bot 还没说过话）；行照列，点不了 */
  wait?: string
  /** 这段对话里能不能画插件的面板：Bot 对话只接工具 */
  panels: boolean
  attach(id: string): Promise<{ ok: boolean; reason?: string } | undefined>
}
type Props = {
  add: ShelfPluginAdd
  attached: readonly string[]
  active: boolean
  /** 接上了：这个新页签的事做完了（有面板的由接入那一步自己切过去） */
  onDone(): void
}
export function ShelfPluginStart({ add, attached, active, onDone }: Props): JSX.Element {
  const tr = useT(),
    [q, setQ] = useState(''),
    [busy, setBusy] = useState<string | null>(null),
    [fail, setFail] = useState<string | null>(null),
    [pending, setPending] = useState<PendingInstall | null>(null),
    [setup, setSetup] = useState<PluginInfo | null>(null)
  const mine = useRequest('installed', () => window.api.plugins.list())
  const market = useRequest('market', async () => {
    const r = await window.api.plugins.registry()
    if (!r.ok) throw Error(r.error)
    return r.entries
  })
  useSubscription(window.api.plugins.onChanged, () => mine.reload())
  const ctx = { mode: add.running ? ('running' as const) : ('new' as const), cli: add.cli, boundPluginIds: attached }
  const agent = add.cli ? agentDisplayName(add.cli) : ''
  const why = (reason?: string): string =>
    reason === 'starting'
      ? tr('chat.plug.starting')
      : reason === 'cli'
        ? tr('chat.plug.status.unsupported', { agent })
        : reason === 'mid-session'
          ? tr('chat.picker.pluginBeforeStart', { agent })
          : reason === 'role'
            ? tr('chat.plug.status.role')
            : tr('chat.shelf.plugFail')
  // 一次只办一件；办的过程里出什么错都留在输入框下面那一行
  const once = async (id: string, work: () => Promise<string | null>): Promise<void> => {
    if (busy) return
    setBusy(id)
    setFail(null)
    setFail(await work().catch((e: unknown) => (e instanceof Error ? e.message : String(e))))
    setBusy(null)
  }
  const attach = async (id: string): Promise<string | null> => {
    const r = await add.attach(id)
    if (!r?.ok) return why(r?.reason)
    onDone()
    return null
  }
  const install = (e: PluginRegistryEntry): void =>
    void once(e.name, async () => {
      const r = await window.api.plugins.install(e.name)
      if (!r.ok) return r.error
      setPending(r)
      return null
    })
  const lacksSecret = async (p: PluginInfo): Promise<boolean> => {
    if (!p.config?.fields.some((f) => f.required && f.type === 'secret')) return false
    const s = await window.api.plugins.configuration('status', p.id)
    return !s.ok || missingRequiredSecrets(p, s.configured).length > 0
  }
  const commit = (x: PendingInstall): void => {
    setPending(null)
    void once(x.name, async () => {
      const r = await window.api.plugins.installCommit(x.token)
      if (!r.ok) return r.error
      const got = (await window.api.plugins.list()).find((p) => p.cli === 'eas' && p.name === x.name)
      if (!got) return tr('chat.shelf.plugFail')
      if (!(await lacksSecret(got))) return attach(got.id)
      setSetup(got)
      return null
    })
  }
  // 配置窗关了：填齐了就接上；没填就停在这儿，它已经在「已安装」里
  const configured = (p: PluginInfo): void => {
    setSetup(null)
    void once(p.id, async () => ((await lacksSecret(p)) ? null : attach(p.id)))
  }
  // 整段对话此刻都接不了（没说过话的 Bot、不能中途接的 agent）：上面说一句，行都点不了
  const gate = pluginRowState('', ctx)
  const wait = add.wait ?? (gate.kind === 'blocked' && gate.hintKey === 'chat.picker.pluginBeforeStart' ? tr(gate.hintKey, { agent }) : undefined)
  const logo = (p: { displayName: string; brandColor?: string; iconDataUrl?: string }): JSX.Element => (
    <PluginLogo name={p.displayName} brandColor={p.brandColor} iconDataUrl={p.iconDataUrl} size={24} radius={6} />
  )
  const idle = idlePlugins(mine.data ?? [], ctx, q)
  const shop = mine.data ? marketPlugins(market.data ?? [], mine.data, ctx, q) : []
  const off = !!busy || !!wait
  return (
    <>
      <ShelfNewTab
        kind="plugins"
        icon={<PlugIcon size={12} />}
        placeholder={tr('chat.shelf.plugFind')}
        query={q}
        onQuery={setQ}
        active={active}
        note={
          (wait ?? fail) && (
            <Notice tone={wait ? 'info' : 'warn'} role="status" className="cs-newtab-note">
              {wait ?? fail}
            </Notice>
          )
        }
        groups={[
          {
            id: 'installed',
            title: tr('chat.shelf.plugIdle'),
            empty: mine.loading && !mine.data ? tr('chat.assetShelf.loading') : q.trim() ? undefined : tr('chat.shelf.plugIdleNone'),
            rows: idle.map((p) => ({
              id: p.id,
              icon: logo(p),
              name: p.displayName,
              detail: p.description,
              go: tr(busy === p.id ? 'chat.shelf.plugBusy' : add.panels && dockPanelOf({ ...p, enabled: true }) ? 'chat.shelf.plugOpen' : 'chat.shelf.plugAttach'),
              disabled: off,
              run: () => void once(p.id, () => attach(p.id))
            }))
          },
          {
            id: 'market',
            title: tr('chat.shelf.plugMarket'),
            empty: market.loading ? tr('chat.assetShelf.loading') : market.error ? tr('chat.shelf.plugMarketFail') : tr('chat.shelf.plugMarketNone'),
            rows: shop.map((e) => ({
              id: 'market:' + e.name,
              icon: logo(e),
              name: e.displayName,
              detail: e.description,
              go: tr(busy === e.name ? 'chat.shelf.plugBusy' : 'chat.shelf.plugInstall'),
              disabled: off,
              run: () => install(e)
            }))
          }
        ]}
      />
      {pending && <PluginInstallDialog pending={pending} onCancel={() => setPending(null)} onConfirm={() => commit(pending)} />}
      {/* 原生 dialog，自己在顶层 */}
      {setup && <PluginConfigurationControls key={setup.id} plugin={setup} initialOpen onClose={() => configured(setup)} />}
    </>
  )
}
