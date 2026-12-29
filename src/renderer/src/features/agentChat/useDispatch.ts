// 把一件事交给另一段对话去做 · 原对话这一侧的状态与动作（2026-12-28 从 AgentChatView 搬出，spec 2026-12-21-dispatch-to-chat-design.md）。
// 两个入口共用：底栏菜单「让 X 去做这件事」（要开「中途换 agent」开关、只能交给另一家），和 @ 角色（不看开关，同一家也行）。
import { useState, type MutableRefObject } from 'react'
import type { CliInfo } from '../../../../shared/agentChat.ts'
import { currentRun, isSwitchCli, type AgentRuns, type SwitchCli } from '../../../../shared/agentRuns.ts'
import { isDispatchKey, type DispatchTask } from '../../../../shared/dispatchTask.ts'
import type { AgentRole } from '../../../../shared/types'
import { useT } from '../../i18n.ts'
import { useStore } from '../../store'
import { useRequest, useSubscription } from '../../ui/effects.ts'
import { uncommittedCount } from '../team/botDispatch.ts'
import { switchEffect, type SwitchEffect } from './agentSwitchModel.ts'
import { useDispatchTasks, type DispatchNotice } from './DispatchTask'
import { dispatchAccount, sendDispatch } from './dispatchActions.ts'
import { dispatchPicks, placeOf, readOnlyRole, roleAgent, type DispatchPick, type DispatchPlace, type DispatchRepo } from './dispatchModel.ts'
import { defaultStartupSandbox } from './startupSandbox.ts'

export interface DispatchInputs {
  histKey: string
  /** canSwitch = 菜单那个入口开着；canRole = 这段对话能 @ 角色（正在跑的普通对话） */
  canSwitch: boolean; canRole: boolean
  current: CliInfo | null; clis: readonly CliInfo[] | null; loggedOut: (id: string) => boolean
  runs: AgentRuns | null; sandboxChoice: string | null; prefs: { chatPermission?: string; defaultSandbox?: string } | null | undefined
  cwd: string; effectiveCwd: string; worktree?: { branch: string }; account: string | null; attachKey: string; projectId: string | null
  /** 换 agent / 交出去同一时刻只有一件 */
  lock: MutableRefObject<boolean>; alive: MutableRefObject<boolean>
  /** 交之前先把这段对话存盘：背景从存档里读 */
  save: () => Promise<boolean>
  /** 选了交给谁 = 不再是「下一条由它接手」 */
  onPick: () => void; onSent: () => void
}
export interface DispatchState {
  tasks: DispatchTask[]; going: boolean; to: CliInfo | undefined; notice: DispatchNotice | null
  pick: (v: DispatchPick | null) => void; place: (p: DispatchPlace) => void
  /** @ 列表里的角色；undefined = 这段对话不出 */
  roles: { list: readonly AgentRole[]; pick: (r: AgentRole) => void } | undefined
  /** null = 交出去了；否则是给用户看的原因，字留在框里 */
  send: (message: string) => Promise<string | null>
}
const onFocus = (emit: () => void): (() => void) => { window.addEventListener('focus', emit); return () => window.removeEventListener('focus', emit) }
export function useDispatch(i: DispatchInputs): DispatchState {
  const tr = useT(), { histKey, current } = i
  const tasks = useDispatchTasks(histKey), cards = useStore((s) => s.roles)
  const [going, setGoing] = useState(false)
  const [, bump] = useState(0)
  const kept = dispatchPicks.get(histKey), picked = kept && (kept.role ? i.canRole : i.canSwitch && kept.cli !== current?.id) ? kept : undefined
  const to = picked && i.clis?.find((c) => c.id === picked.cli), readOnly = readOnlyRole(picked?.role)
  const pick = (v: DispatchPick | null): void => { i.onPick(); if (v) dispatchPicks.set(histKey, v); else dispatchPicks.delete(histKey); bump((n) => n + 1) }
  /** 权限按「从现在这家派出去」算：这段对话以前换给过它、那时是什么档，都不作数。同一家就按新开一段算 */
  const effectOf = (id: SwitchCli): SwitchEffect =>
    switchEffect(id, i.runs && id !== current?.id ? { ...i.runs, runs: [currentRun(i.runs)] } : null, { sandboxChoice: i.sandboxChoice, chatPermission: i.prefs?.chatPermission, defaultSandbox: i.prefs?.defaultSandbox })
  const usable = (id: SwitchCli): boolean => { const c = i.clis?.find((x) => x.id === id); return !!c?.available && !!c.chatSupported && !i.loggedOut(id) && effectOf(id) !== 'readonly' }
  const pickRole = (role: AgentRole): void => { if (isSwitchCli(current?.id)) pick({ cli: roleAgent(role, current.id, usable), role }) }

  // 读不到就不提醒；真开不出独立分支，发的时候会说
  const { data: repo = null, reload } = useRequest<DispatchRepo>(to ? `${to.id}\n${i.effectiveCwd}` : null, () => window.api.git.status(i.effectiveCwd).then((g) => ({ ok: g.isRepo && !g.unborn, dirty: uncommittedCount(g) })))
  useSubscription(to ? onFocus : null, () => reload()) // 去别处提交完回来，数字要跟上

  const send = async (message: string): Promise<string | null> => {
    if (i.lock.current) return tr('chat.switch.no.switching')
    if (!picked || !isSwitchCli(to?.id)) return tr('chat.dispatch.no.kind')
    i.lock.current = true
    setGoing(true)
    const place = placeOf(picked.place, repo, readOnly)
    try {
      if (!await i.save()) return tr('chat.view.saveFailKept')
      const theirs = dispatchAccount(await window.api.accounts.get(), to.id, i.account)
      if (!theirs) return tr('chat.dispatch.no.account')
      const failed = await sendDispatch({
        from: histKey, cli: to.id, message, place, accountId: theirs, attachKey: i.attachKey, ...(picked.role ? { roleId: picked.role.id } : {}),
        // 原对话自己就在独立分支里：从那条分支再开一条；同一个目录就是它那个目录
        ...(place === 'tree' ? { cwd: i.cwd, ...(i.worktree ? { base: i.worktree.branch } : {}) } : { cwd: i.effectiveCwd }),
        sandbox: i.sandboxChoice ?? defaultStartupSandbox(i.prefs?.chatPermission, i.prefs?.defaultSandbox)
      }, i.projectId)
      if (failed) return tr(`chat.dispatch.no.${failed.reason}`) + (failed.reason === 'failed' && failed.error ? ' ' + failed.error : '')
      dispatchPicks.delete(histKey)
      i.onSent()
      return null
    } catch {
      return tr('chat.dispatch.no.failed')
    } finally {
      i.lock.current = false
      if (i.alive.current) setGoing(false)
    }
  }
  return {
    tasks, going, to, pick, send, place: (place) => { if (picked) pick({ ...picked, place }) },
    notice: to && isSwitchCli(to.id) ? { cli: to, effect: effectOf(to.id), place: placeOf(picked?.place, repo, readOnly), repo, ...(picked?.role ? { role: picked.role } : {}) } : null,
    roles: i.canRole && !isDispatchKey(histKey) ? { list: cards, pick: pickRole } : undefined
  }
}
