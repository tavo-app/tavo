// 「给 X 加一个下级」（协作面板 P3 T32）：拖专家卡到树上、或在详情里点「加一个下级」时弹出。
// 写一句任务（可选验收标准）→ 以 X 的身份调 team_spawn（hostTrigger: 'user'）→ 照弹批次确认卡（花钱的事每次都过目）。
// X 是成员时，派成之后宿主给它捎一句话：下级交付会推给它、由它验收 —— 不然它收到一份不知情的交付（P3 评审）。

import { useMemo, useState } from 'react'
import { useT } from '../../i18n.ts'
import { useStore } from '../../store'
import { isCommitEnter } from '../../ui/imeEnter'
import { userTeamSpawn } from '../../mcpHandler'
import { uniqueRoleName, type DropTarget } from './teamDnd'
import { roleText } from '../../roleText'
import { usePluginRoles } from './pluginRoles'
import { getTeamBriefs } from './useTeamBriefs'
import { ModalShell } from '../../ui/ModalShell'

export function TeamAddMember({ target, roleId: initialRole, cwd, takenRoles, onClose }: {
  target: DropTarget
  roleId?: string
  cwd: string
  /** 项目里已经在用的成员角色名（新名字避开它们） */
  takenRoles: readonly string[]
  onClose: () => void
}): JSX.Element {
  const tr = useT()
  const stored = useStore((s) => s.roles)
  // 插件岗位（P3 T35）现取现合；合并写在组件里，别写进 store 选择器（每次返回新数组 = 无限重渲染）
  const pluginRoles = usePluginRoles()
  const roles = useMemo(() => [...stored, ...pluginRoles], [stored, pluginRoles])
  const [roleId, setRoleId] = useState(initialRole ?? roles[0]?.id ?? '')
  const [task, setTask] = useState('')
  const [accept, setAccept] = useState('')
  const card = roles.find((r) => r.id === roleId)
  const roleName = card?.name ?? roleId

  // 先关这个框再派：派活会弹批次确认卡，两层弹窗叠着谁也看不清。出错用确认框告诉用户（一句原因）
  const submit = (): void => {
    if (!task.trim() || !roleId) return
    const name = uniqueRoleName(roleId, takenRoles)
    const t = task.trim()
    onClose()
    void (async () => {
      try {
        const r = (await userTeamSpawn(
          { goal: t.slice(0, 120), agents: [{ role: name, task: t, role_id: roleId, ...(accept.trim() ? { accept: accept.trim() } : {}) }] },
          { agentSessionId: target.sessionId, project: cwd }
        )) as { spawned?: unknown[] }
        // 上级是普通对话时不用捎：用户就是从那段对话来的。项目 Bot 要捎 —— 交付会推给它，它得知道多了谁
        const told = target.depth >= 1 || getTeamBriefs()?.find((b) => b.id === target.sessionId)?.owner === 'bot'
        if (told && r?.spawned?.length) {
          void window.api.agentChat.teamHostNote(
            target.sessionId,
            `用户在面板上给你加了一个下级 \`${name}\`（${roleName}），任务：${t}。它交付后会推给你，由你验收（team_send：accept 验收 / reject 退回）。`, // i18n-allow: 发给 AI 的原文
            tr('teamUi.msg.added', { who: card ? roleText(card, 'name') : roleId, task: t })
          )
        }
      } catch (e) {
        useStore.getState().requestConfirm({ message: tr('teamUi.add.failed', { why: String((e as Error).message ?? e) }), confirmLabel: tr('teamUi.add.ok'), onConfirm: () => {} })
      }
    })()
  }

  // 挂到 body（ModalShell 管）：看板自己在放大出场，fixed 定位会跟着它跑
  return (
    <ModalShell onClose={onClose} initialFocus="textarea" mask={{ className: 'tm-add-mask', 'data-testid': 'tm-add', 'data-rp-portal': '' }} box={{ className: 'tm-add', 'aria-label': tr('teamUi.add.title', { who: target.label }) }}>
        <div className="tm-add-h">{tr('teamUi.add.title', { who: target.label })}</div>
        <label className="tm-field">
          <span>{tr('teamUi.add.role')}</span>
          <select className="ui-input" data-testid="tm-add-role" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
            {roles.map((r) => <option key={r.id} value={r.id}>{roleText(r, 'name')}</option>)}
          </select>
        </label>
        <label className="tm-field">
          <span>{tr('teamUi.add.task')}</span>
          <textarea className="ui-input" data-testid="tm-add-task" rows={3} value={task} placeholder={tr('teamUi.add.taskPh')} onChange={(e) => setTask(e.target.value)} />
        </label>
        <label className="tm-field">
          <span>{tr('teamUi.add.accept')}</span>
          <input className="ui-input" data-testid="tm-add-accept" value={accept} placeholder={tr('teamUi.add.acceptPh')} onChange={(e) => setAccept(e.target.value)} onKeyDown={(e) => {
            if (!isCommitEnter(e)) return
            e.preventDefault() // 提交当场就关掉这个框、焦点还给打开它的「⋯」：不吃掉的话同一下回车会把那个菜单又点开
            submit()
          }} />
        </label>
        <div className="tm-row">
          <button className="ui-btn ui-btn--sm ui-btn--ghost" onClick={onClose}>{tr('teamUi.add.cancel')}</button>
          <button className="ui-btn ui-btn--sm ui-btn--primary" data-testid="tm-add-go" disabled={!task.trim()} data-tip={tr('teamUi.add.hint')} onClick={submit}>{tr('teamUi.add.go')}</button>
        </div>
    </ModalShell>
  )
}
