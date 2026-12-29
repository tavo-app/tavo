// Bot 改动合回主线的确认面板（主进程 projectBot/botMerge.ts，P2）。
// 用户在输入框下方点「合并回主线」才打开；面板先拿合并预检，点确认才发起合并（主线只在人点头后前进）。
// 冲突 / 回归没过：主线不动、会话也没关，给一个按钮把情况写进草稿，让 Bot 在自己的树里处理。
import { useEffect, useId, useRef, useState } from 'react'
import { useT } from '../../i18n'
import { CheckIcon, ChevronRightIcon, FileIcon, PlusIcon, WarnIcon } from '../../ui/Icons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import type { BotConversationKey } from '../../../../shared/botConversation'
import type { BotMergeMemory, BotMergeResult, BotMergeStatus } from '../../../../shared/botToolConversation'

type Phase = { kind: 'checking' } | { kind: 'status'; status: BotMergeStatus } | { kind: 'running'; status: BotMergeStatus } |
  { kind: 'failed'; status: BotMergeStatus; result: Failure } | { kind: 'error' }
/** 宿主拒了（`busy` = 这一轮在跑或派出去的人没收尾）也按失败显示 */
type Failure = Exclude<BotMergeResult, { ok: true }> | { ok: false; reason: 'busy' }

const SHOWN = 8

export function BotMergePanel({ conversation, mountId, onClose, onMerged, onDraft }: {
  conversation: BotConversationKey
  mountId?: string
  onClose: () => void
  onMerged: () => void
  /** 冲突 / 回归没过时，把要 Bot 处理的话放进草稿（不自动发） */
  onDraft: (text: string) => void
}): JSX.Element {
  const t = useT(), listId = useId(), [listed, setListed] = useState(false)
  const [phase, setPhase] = useState<Phase>({ kind: 'checking' })
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    void window.api.projectBots.mergeStatusToolConversation(conversation).then((r) => {
      if (!alive.current) return
      setPhase(r.ok && r.value ? { kind: 'status', status: r.value } : { kind: 'error' })
    }, () => { if (alive.current) setPhase({ kind: 'error' }) })
    return () => { alive.current = false }
  }, [conversation.projectId, conversation.botId, conversation.conversationId])

  const merge = async (status: BotMergeStatus) => {
    if (!mountId) return
    setPhase({ kind: 'running', status })
    const r = await window.api.projectBots.mergeToolConversation(conversation, mountId).catch(() => null)
    if (!alive.current) return
    if (!r?.ok) { setPhase({ kind: 'failed', status, result: r?.code === 'bot-busy' ? { ok: false, reason: 'busy' } : { ok: false, reason: 'git' } }); return }
    if (r.value.ok) { onMerged(); onClose(); return }
    setPhase({ kind: 'failed', status, result: r.value })
  }

  const mainline = 'status' in phase ? phase.status.mainline : ''
  const files = (list: string[]) => <ul className="pbot-merge-files">
    {list.slice(0, SHOWN).map((f) => <li key={f} dir="ltr">{f}</li>)}
    {list.length > SHOWN && <li>{t('teamUi.bot.merge.more', { n: list.length - SHOWN })}</li>}
  </ul>

  return <section className="ui-card ui-card--compact pbot-merge" data-bot-merge={phase.kind} aria-label={t('teamUi.bot.merge.action')}>
    <strong>{mainline ? t('teamUi.bot.merge.title', { mainline }) : t('teamUi.bot.merge.action')}</strong>
    {phase.kind === 'checking' && <p role="status">{t('teamUi.bot.merge.checking')}</p>}
    {phase.kind === 'error' && <p role="alert">{t('teamUi.bot.merge.fail.git')}</p>}
    {phase.kind === 'status' && phase.status.blocked && <p role="status" data-bot-merge-blocked={phase.status.blocked}>{t(`teamUi.bot.merge.blocked.${phase.status.blocked}`, { mainline })}</p>}
    {(phase.kind === 'status' && !phase.status.blocked || phase.kind === 'running') && <>
      <div className="pbot-merge-chips">
        <button type="button" className="ui-chip ui-chip--status" data-bot-merge-files aria-expanded={listed} aria-controls={listed ? listId : undefined} onClick={() => setListed(!listed)}>
          <FileIcon size={12} />{t('teamUi.bot.merge.files', { n: phase.status.files.length })}<ChevronRightIcon size={10} /></button>
        {phase.status.uncommitted > 0 && <span className="ui-chip ui-chip--status" data-bot-merge-uncommitted={phase.status.uncommitted} tabIndex={0} data-tip={t('teamUi.bot.merge.uncommittedTip')}>
          <PlusIcon size={12} />{t('teamUi.bot.merge.uncommitted', { n: phase.status.uncommitted })}</span>}
        {phase.status.testCmd
          ? <span className="ui-chip ui-chip--status" tabIndex={0} data-tip={t('teamUi.bot.merge.testsTip', { cmd: phase.status.testCmd })}><CheckIcon size={12} />{t('teamUi.bot.merge.tests')}</span>
          : <span className="ui-chip ui-chip--status ui-chip--warn" tabIndex={0} data-tip={t('teamUi.bot.merge.noTestsTip')}><WarnIcon size={12} />{t('teamUi.bot.merge.noTests')}</span>}
      </div>
      <MotionDisclosure open={listed} id={listId}>{() => files(phase.status.files)}</MotionDisclosure>
      <p>{t('teamUi.bot.merge.after')}</p>
    </>}
    {phase.kind === 'running' && <p role="status">{t('teamUi.bot.merge.running')}</p>}
    {phase.kind === 'failed' && <>
      <p role="alert" data-bot-merge-failed={phase.result.reason}>{t(`teamUi.bot.merge.fail.${phase.result.reason}`, { mainline })}</p>
      {phase.result.reason === 'conflict' && files(phase.result.files)}
      {phase.result.reason === 'tests-failed' && <pre className="pbot-merge-output" dir="ltr">{phase.result.output.slice(-1500)}</pre>}
      {'detail' in phase.result && phase.result.detail && <pre className="pbot-merge-output" dir="ltr">{phase.result.detail}</pre>}
    </>}
    <div className="pbot-merge-actions">
      {phase.kind === 'status' && !phase.status.blocked &&
        <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" data-bot-merge-confirm disabled={!mountId} onClick={() => void merge(phase.status)}>{t('teamUi.bot.merge.confirm')}</button>}
      {phase.kind === 'failed' && phase.result.reason === 'conflict' &&
        <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" data-bot-merge-hand onClick={() => { onDraft(conflictNote(mainline, (phase.result as { files: string[] }).files)); onClose() }}>{t('teamUi.bot.merge.handConflict')}</button>}
      {phase.kind === 'failed' && phase.result.reason === 'tests-failed' &&
        <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" data-bot-merge-hand onClick={() => { onDraft(testsNote(phase.status.testCmd ?? '', (phase.result as { output: string }).output)); onClose() }}>{t('teamUi.bot.merge.handTests')}</button>}
      {phase.kind !== 'running' && <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-bot-merge-close onClick={onClose}>{t('teamUi.bot.merge.close')}</button>}
    </div>
  </section>
}

/** 合进主线后整理记忆的回执（主进程 projectBot/mergeMemory.ts，P3）。还在整理（或面板手里的快照还没带上回执）时每 2 秒问一次，
 *  最多问 6 分钟：合并时推给面板的快照早于整理结果，之后的存档快照会被当旧的丢掉，所以不靠推送 */
const POLL_MS = 2000, POLL_FOR = 6 * 60_000
export function BotMergedMemory({ conversation, memory, onOpen }: {
  conversation: BotConversationKey
  memory?: BotMergeMemory
  /** 打开这个 Bot 的记忆页 */
  onOpen: () => void
}): JSX.Element | null {
  const t = useT()
  const [got, setGot] = useState<BotMergeMemory | undefined>(memory)
  const { projectId, botId, conversationId } = conversation
  useEffect(() => { if (memory && memory.state !== 'running') setGot(memory) }, [memory])
  const settled = !!got && got.state !== 'running'
  useEffect(() => {
    if (settled) return
    let alive = true
    const end = Date.now() + POLL_FOR
    const tick = (): void => {
      void window.api.projectBots.workspaceToolConversation({ projectId, botId, conversationId }).then((r) => {
        if (!alive) return
        const m = r.ok && r.value?.kind === 'merged' ? r.value.memory : undefined
        if (m) setGot(m)
        if ((!m || m.state === 'running') && Date.now() < end) timer = window.setTimeout(tick, POLL_MS)
      }, () => { if (alive && Date.now() < end) timer = window.setTimeout(tick, POLL_MS) })
    }
    let timer = window.setTimeout(tick, 0)
    return () => { alive = false; window.clearTimeout(timer) }
  }, [settled, projectId, botId, conversationId])
  if (!got || got.state === 'off') return null
  const text = got.state === 'running' ? t('teamUi.bot.merge.memory.running')
    : got.state === 'failed' ? t('teamUi.bot.merge.memory.failed')
    : got.saved + got.pending === 0 && got.skipped === 0 ? (got.tests?.length ? '' : t('teamUi.bot.merge.memory.none'))
    : [got.saved + got.pending > 0 ? t('teamUi.bot.merge.memory.done', { saved: got.saved, pending: got.pending }) : '',
       got.skipped > 0 ? t('teamUi.bot.merge.memory.skipped', { n: got.skipped }) : ''].filter(Boolean).join(' ')
  return <div className="pbot-chat-note" data-bot-merge-memory={got.state} role="status">
    {text}
    {got.state === 'done' && got.saved + got.pending > 0 &&
      <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-bot-merge-memory-open onClick={onOpen}>{t('teamUi.bot.merge.memory.open')}</button>}
    {/* 能写成测试、还没写的规矩：没落档，列出来让用户定要不要派人写（main/projectBot/mergeMemory.ts） */}
    {got.state === 'done' && !!got.tests?.length && <div data-bot-merge-tests>
      {t('teamUi.bot.merge.memory.tests')}
      {got.tests.map((x) => <div key={x}>{'· ' + x}</div>)}
    </div>}
  </div>
}

// 放进草稿发给 Bot 的话：给模型看的原文，按规矩保持中文
const conflictNote = (mainline: string, files: string[]) =>
  `合回 ${mainline} 时这几个文件有冲突：${files.join('、')}。请在你的分支上把 ${mainline} 合进来、解决冲突并提交，弄好告诉我，我再合并。` // i18n-allow: 放进输入框发给 AI 的原文
const testsNote = (cmd: string, output: string) =>
  `合回主线前跑回归（${cmd}）没过，输出最后一段：\n${output.slice(-1500)}\n请在你的分支上修好并提交，弄好告诉我，我再合并。` // i18n-allow: 放进输入框发给 AI 的原文
