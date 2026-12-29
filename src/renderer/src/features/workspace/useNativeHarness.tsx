// 原生 Harness（随包的 omp）的状态 + 配置面板，首启引导和设置页共用。
//
// **共用一份，不各写一份**：这两处原来各自只认 Claude Code / Codex，随包的这个大脑
// 在两处都没有入口。分头补的话，状态怎么折、面板怎么开、配完怎么刷新，会在两边长出两个版本，
// 其中一个迟早漏字段（首启引导「配好了还一直弹」就是这么来的，见 nativeHarness.ts 文件头）。
//
// 配置面板就是 AI 对话里那个 `OmpSetupPanel`，不另做一套 —— 服务商 / 登录 / 模型三步的措辞和判据
// 只在它那里维护一份。
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CliInfo } from '../../../../shared/agentChat'
import {
  nativeHarnessView,
  type NativeHarnessAction,
  type NativeHarnessView
} from '../../../../shared/nativeHarness'
import { useT } from '../../i18n.ts'
import { OmpSetupPanel } from '../agentChat/OmpSetupPanel'
import { CheckIcon } from '../../ui/Icons'

type Tr = ReturnType<typeof useT>

/** 状态那一行的字。key 全部写成字面量 —— 拼 key 绕得过类型检查，绕不过「英文缺键」。 */
export function harnessStateText(tr: Tr, view: NativeHarnessView): string {
  switch (view.k) {
    case 'checking':
      return tr('settings.nativeHarness.checking')
    case 'unreadable':
      return tr('settings.nativeHarness.unreadable')
    case 'missing':
      return tr('settings.nativeHarness.missing')
    case 'provider':
      return tr('settings.nativeHarness.provider')
    case 'login':
      return tr('settings.nativeHarness.login')
    case 'model':
      return tr('settings.nativeHarness.model')
    case 'ready':
      return tr('settings.nativeHarness.ready')
  }
}

/** 状态胶囊：与 Claude Code / Codex 卡片上的 `CliStateLabel` 同一套 `ac-ob-tag`，三张卡看起来是一类东西。 */
export function HarnessTag(props: { view: NativeHarnessView }): JSX.Element {
  const tr = useT()
  const { view } = props
  const cls = view.k === 'ready' ? ' ok' : view.k === 'login' || view.k === 'model' ? ' warn' : ''
  return (
    <span className={`ac-ob-tag${cls}`}>
      {view.k === 'ready' && <CheckIcon size={10} />} {harnessStateText(tr, view)}
    </span>
  )
}

/** 状态后面跟的细节：已选的服务商 / 模型。没有就是空串。 */
export function harnessDetailText(view: NativeHarnessView): string {
  if (view.k === 'login' || view.k === 'model') return view.provider ?? ''
  if (view.k === 'ready') return [view.provider, view.model].filter(Boolean).join(' · ')
  return ''
}

export function harnessActionText(tr: Tr, action: NativeHarnessAction): string {
  switch (action) {
    case 'setup':
      return tr('settings.nativeHarness.actionSetup')
    case 'continue':
      return tr('settings.nativeHarness.actionContinue')
    case 'change':
      return tr('settings.nativeHarness.actionChange')
    case 'recheck':
      return tr('settings.nativeHarness.actionRecheck')
    case 'none':
      return ''
  }
}

/** 按钮点下去做什么：重查 or 打开面板。 */
export function harnessActionRun(h: NativeHarnessHandle, action: NativeHarnessAction): void {
  if (action === 'recheck') h.refresh()
  else if (action !== 'none') h.open()
}

export interface NativeHarnessHandle {
  view: NativeHarnessView
  /** 重新查一次状态 */
  refresh: () => void
  /** 打开配置面板。拿不到随包的 CLI 信息时 `openFailed` 置位 */
  open: () => void
  /** 打开面板这一步没成（读不到 CLI 清单 / 清单里没有它） */
  openFailed: boolean
  /** 面板本体。没开时是 null，直接丢进 JSX 里渲染即可 */
  panel: JSX.Element | null
}

/** `enabled`（缺省开）：为假时不调 `omp.status`、不挂聚焦重查 —— 首启权限屏开着时用（C 期任务 6：确认之前不探三家）；
 *  变真的那一刻当场查一次 */
export function useNativeHarness(o?: { enabled?: boolean }): NativeHarnessHandle {
  const enabled = o?.enabled ?? true
  const [view, setView] = useState<NativeHarnessView>({ k: 'checking' })
  const [cli, setCli] = useState<CliInfo | null>(null)
  const [openFailed, setOpenFailed] = useState(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  const refresh = useCallback((): void => {
    void window.api.omp
      .status()
      .then((st) => { if (alive.current) setView(nativeHarnessView(st ?? undefined, st == null)) })
      .catch(() => { if (alive.current) setView(nativeHarnessView(undefined, true)) })
  }, [])

  useEffect(() => {
    if (!enabled) return
    refresh()
    // 用户去别处（浏览器授权页 / 终端）折腾完回到 app 时重查，不轮询
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh, enabled])

  const open = useCallback((): void => {
    setOpenFailed(false)
    void window.api.agentChat
      .listClis()
      .then((list) => {
        if (!alive.current) return
        const omp = list.find((c) => c.id === 'omp')
        if (omp) setCli(omp)
        else setOpenFailed(true)
      })
      .catch(() => { if (alive.current) setOpenFailed(true) })
  }, [])

  const panel = cli ? (
    <OmpSetupPanel
      key={cli.id}
      cli={cli}
      onCancel={() => { setCli(null); refresh() }}
      onDone={() => { setCli(null); refresh() }}
    />
  ) : null

  return { view, refresh, open, openFailed, panel }
}
