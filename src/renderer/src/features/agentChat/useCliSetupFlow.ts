// 「装 → 登录」状态机的订阅与动作（首启 C 期任务 4：从 CliSetupPanel.tsx 的 CliSetupDialog 原样搬出来）。
//
// 归约规则在 shared/cliSetupFlow.ts（纯函数，有单测）；这里只接线：
//   · 订阅主进程的安装推送（onInstall），只认自己这家；
//   · 挂载时读一次安装快照（installSnapshot）—— 窗口重载 / 弹窗重开时主进程那边可能还在装，
//     由 restoreInstallSnapshot 判要不要接上（装好了但从「没装」入口进来、而命令其实不在 → 不接）；
//   · installPlan 取「换一种装法」的选项；
//   · begin：主进程只有一个安装槽位（cliAuth/slot.ts），被占着时 startInstall 回 ok:false → 落「没装上」；
//   · cancel：按 taskId 取消，不是自己发起的任务主进程拒绝 → actionError。
// 界面上的东西（Esc / Tab、小游戏、帮助折叠、临时终端、胶囊长什么样）仍在 CliSetupDialog；
// 首启 A 屏在面板里换内容（workspace/firstRun/ConnectProgress.tsx，C 期任务 5）用的也是这一个 hook，不另写一份。
import { useEffect, useRef, useState } from 'react'

import { flowNext, initialFlow, type FlowEvent, type SetupStep } from '../../../../shared/cliSetupFlow'
import { restoreInstallSnapshot } from '../../../../shared/cliInstallPolicy'
import type { AgentKind, CliAuthStatus, InstallState } from '../../../../shared/types'
import { useT } from '../../i18n.ts'

export type CliSetupFlowApi = {
  step: SetupStep
  /** 缩成右下角胶囊了没（状态机里的明确状态：装到头了自动还原） */
  minimized: boolean
  /** 安装快照读回来了没。没回来之前不许开装（否则会和正在跑的那次抢槽位） */
  hydrated: boolean
  options: { via: string; cmd: string }[]
  actionError: string
  /** 开装。cmd 缺省用 installCmd（用户在「换一种装法」里选过就传选的那条） */
  begin(cmd?: string): void
  cancel(): void
  loginDone(status: CliAuthStatus | null): void
  minimize(): void
  restore(): void
  /** 界面层要报的一句错（如「已有别的设置任务」） */
  showError(message: string): void
}

export function useCliSetupFlow(o: {
  cli: AgentKind
  from: 'install' | 'login'
  installCmd?: string
  autoStart?: boolean
  /** 自家安装状态每来一次（含快照恢复）先调一下：界面层据此收小游戏、重置「登录并继续」 */
  onInstallEvent?: (s: InstallState) => void
}): CliSetupFlowApi {
  const { cli, from, installCmd, autoStart } = o
  const t = useT()
  const [flow, setFlow] = useState(() => initialFlow(from))
  const [hydrated, setHydrated] = useState(false)
  const [actionError, setActionError] = useState('')
  const [options, setOptions] = useState<{ via: string; cmd: string }[]>([])
  const aliveRef = useRef(true)
  const eventRef = useRef(o.onInstallEvent)
  eventRef.current = o.onInstallEvent
  const dispatch = (e: FlowEvent): void => setFlow((f) => flowNext(f, cli, e))
  const step = flow.step

  const started = useRef(false)
  useEffect(() => {
    if (!hydrated || !autoStart || started.current) return
    if (step.k !== 'confirm' || !installCmd) return
    started.current = true
    begin()
  }, [autoStart, step.k, installCmd, hydrated])

  useEffect(() => {
    aliveRef.current = true
    let eventSeen = false
    const apply = (s: InstallState): void => {
      if (!aliveRef.current || s.cli !== cli) return
      eventRef.current?.(s)
      dispatch({ t: 'install-state', s, fallbackError: t('chat.cliSetup.installIncomplete') })
    }
    const off = window.api.cliAuth.onInstall((s) => { if (s.cli === cli) { eventSeen = true; apply(s) } })
    void window.api.cliAuth.installSnapshot(cli).then(async (s) => {
      if (!aliveRef.current) return
      if (s && !eventSeen) {
        const installed = s.phase === 'done' && from === 'install' ? (await window.api.cliAuth.check(cli)).installed : true
        if (!aliveRef.current) return
        if (!eventSeen && restoreInstallSnapshot(s.phase, from, installed)) { started.current = true; apply(s) }
      }
      setHydrated(true)
    }).catch(() => { if (aliveRef.current) { setActionError(t('chat.cliSetup.readTaskFail')); setHydrated(false) } })
    void window.api.skill.installPlan().then((p) => { if (aliveRef.current) setOptions(p[cli].options) }).catch(() => {})
    return () => {
      aliveRef.current = false
      off()
    }
  }, [cli])

  const begin = (cmd?: string): void => {
    const choice = cmd ?? installCmd ?? ''
    if (!choice || !hydrated) return
    setActionError('')
    dispatch({ t: 'begin', now: Date.now(), preparing: t('chat.cliSetup.preparing') })
    void window.api.cliAuth.startInstall(cli, choice).then((r) => {
      if (!aliveRef.current || r.ok) return
      dispatch({ t: 'start-failed', error: r.error || t('chat.cliSetup.startProcFail') })
    }).catch((error: unknown) => { if (aliveRef.current) dispatch({ t: 'start-failed', error: t('chat.cliSetup.startFail', { err: String(error) }) }) })
  }

  const cancel = (): void => {
    void window.api.cliAuth.cancelInstall(cli, step.k === 'installing' ? step.state.taskId : undefined)
      .then((r) => { if (!r.ok) setActionError(t('chat.cliSetup.cancelNotOwner')) })
      .catch(() => setActionError(t('chat.cliSetup.cancelNotSent')))
  }

  return {
    step,
    minimized: flow.minimized,
    hydrated,
    options,
    actionError,
    begin,
    cancel,
    loginDone: (status) => dispatch({ t: 'login-done', status }),
    minimize: () => dispatch({ t: 'minimize' }),
    restore: () => dispatch({ t: 'restore' }),
    showError: setActionError
  }
}
