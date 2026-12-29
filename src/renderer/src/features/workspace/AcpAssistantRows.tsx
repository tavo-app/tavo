import { useEffect, useId, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react'

import { useT } from '../../i18n.ts'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import { HelpTip } from '../../ui/HelpTip'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { SmoothWidth } from '../../ui/motion/SmoothWidth'
import { SwapText } from '../../ui/motion/SwapText.tsx'
import { AcpSetupPanel, type AcpCli } from '../agentChat/AcpSetupPanel'
import { chosenAcpAgents } from '../agentChat/chosenAcp.ts'
import { announceCliSetupChanged } from '../agentChat/cliSetupSignal'
import { readLastCli } from '../agentChat/pickCli.ts'
import { SettingFold } from './SettingFold'
import { createAcpAssistants } from './acpAssistants.ts'
import { ACP_ROW_BUTTON, ACP_ROW_STATE_TEXT, type AcpRow, type AssistantRows } from './assistantRows.ts'

type OnPress = (row: AcpRow, button: HTMLButtonElement) => void

function AgentRow({ row, small, onPress }: { row: AcpRow; small?: boolean; onPress?: OnPress }): JSX.Element {
  const t = useT()
  const name = row.displayName
  const status = t(row.checking ? 'chat.setup.detecting' : ACP_ROW_STATE_TEXT[row.state])
  const label = t(ACP_ROW_BUTTON[row.state])
  // 双击的第二下不算（开说明会开出两页）。忙的时候只是不理，不真禁用：焦点还在这颗上，检测完接着能按
  const press = (e: MouseEvent<HTMLButtonElement>): void => { if (e.detail < 2 && !row.busy) onPress?.(row, e.currentTarget) }
  return (
    <div className="ac-assistant-row cset-agent" data-acp-row={row.id} data-row-state={row.state}>
      <div className="ac-assistant-id">
        <CliBrandIcon cliId={row.id} size={20} />
        <div>
          <strong>{name}</strong>
          <span className="cset-agent-say" role="status"><SwapText text={status} /></span>
          {row.state === 'failed' && !row.checking && <HelpTip text={row.reason || t('chat.view.detectIncomplete')} label={`${name} · ${status}`} />}
        </div>
      </div>
      <button type="button" className={`ui-btn${small ? ' ui-btn--sm' : ''}`} aria-label={`${label} · ${name}`} aria-busy={row.busy} aria-disabled={row.busy} onClick={press}>
        <SmoothWidth><SwapText text={label} /></SmoothWidth>
      </button>
    </div>
  )
}

/** 画面：不碰接口（测试逐个状态渲染它） */
export function AcpAssistantList({ rows, onPress }: { rows: AssistantRows; onPress?: OnPress }): JSX.Element {
  const t = useT()
  return <>
    {rows.featured.map((row) => <AgentRow key={row.id} row={row} onPress={onPress} />)}
    {rows.more.length > 0 && <SettingFold label={t('chat.cliMenu.more', { n: rows.more.length })} hook="ai-more">
      {rows.more.map((row) => <AgentRow key={row.id} row={row} small onPress={onPress} />)}
    </SettingFold>}
  </>
}

export function AcpAssistantRows(): JSX.Element {
  const id = useId()
  const [agents] = useState(() => createAcpAssistants(window.api, () => ({ last: readLastCli(), chosen: chosenAcpAgents() })))
  const rows = useSyncExternalStore(agents.subscribe, agents.rows, agents.rows)
  const [setup, setSetup] = useState<AcpCli | null>(null)
  /** 点开登录面板的那颗：关了把焦点还给它 */
  const opener = useRef<HTMLButtonElement | null>(null)
  const open = useRef(false)
  useEffect(() => {
    open.current = true
    const stop = agents.start()
    return () => { open.current = false; stop() }
  }, [agents])
  useEffect(() => {
    if (setup) return
    opener.current?.focus({ preventScroll: true })
    opener.current = null
  }, [setup])

  const guide = (url: string): void => { void window.api.shell.openExternal(url).catch(() => {}) }
  const press = async (row: AcpRow, button: HTMLButtonElement): Promise<void> => {
    if (row.state === 'unverified') return guide(row.docsUrl)
    if (row.state === 'ready' || row.state === 'installed' || row.state === 'failed') return agents.recheck(row.id)
    const cli = row.cli ?? await agents.find(row.id)
    if (!open.current || opener.current) return // 现查的时候关了这一页，或另一家的面板已经开了
    if (!cli?.acp) return guide(row.docsUrl)
    opener.current = button
    setSetup({ ...cli, acp: cli.acp })
  }
  const close = (done: boolean): void => {
    const { id: cliId } = setup!
    setSetup(null)
    if (done) announceCliSetupChanged()
    void agents.reread(cliId)
  }
  return <>
    <MotionDisclosure open={rows.featured.length + rows.more.length > 0} id={id} className="cset-agents">
      <AcpAssistantList rows={rows} onPress={(row, button) => { void press(row, button) }} />
    </MotionDisclosure>
    {setup && <AcpSetupPanel key={setup.id} cli={setup} onDone={() => close(true)} onCancel={() => close(false)} />}
  </>
}
