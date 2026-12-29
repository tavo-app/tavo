// 项目 Bot 对话的协作页：它派出去的真成员（2026-12-10）。数据与画法同普通对话一套（agentChat/ShelfCrewPanel.tsx 的
// useCrewModel / ShelfCrewPanel），这里只补 Bot 的几样：归属认哪个 Bot 的哪段对话、归档从 projectBots.crew 读、
// 交付文件经 projectBots.crewFile 打开（主进程只认账本里他交的那一条，渲染层给不了路径）。
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AssetProblem } from '../../../../shared/assetTransfer'
import type { BotConversation, BotConversationKey } from '../../../../shared/botConversation'
import type { BotIdentity } from '../../../../shared/projectBot'
import type { ArchivedBatch, CrewFileRef, CrewFilter } from '../../../../shared/shelfCrew'
import { outputKindOf } from '../../../../shared/turnOutputOps'
import { useT } from '../../i18n'
import { useStore } from '../../store'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { Notice } from '../../ui/Notice'
import { openFailKey } from '../agentChat/AssetTransferPanel'
import type { ShelfUiFeed } from '../agentChat/conversationShelfFeed'
import { ShelfCrewPanel, useCrewModel, type CrewModel } from '../agentChat/ShelfCrewPanel'
import { useShelfFullOpen } from '../agentChat/shelfFullOpen'
import { useBotLeadId } from '../team/useTeamBriefs'
import { CrewGraphDialog } from './CrewGraphDialog'

// 普通对话靠它在归档落盘前先画出来；Bot 的批次只认主进程的花名册
const NONE: ArchivedBatch[] = []

export function useBotCrew(k: BotConversationKey, doc: BotConversation | null, feed: ShelfUiFeed, shown: boolean): CrewModel {
  const projectPath = useStore((s) => s.projects.find((p) => p.id === k.projectId)?.path) ?? ''
  const origin = useMemo(() => ({ moduleId: k.botId, historyKey: k.conversationId }), [k])
  const read = useCallback(() => window.api.projectBots.crew(k), [k])
  const model = useCrewModel({
    feed,
    origin,
    projectPath,
    sid: useBotLeadId(k),
    shown: shown && !!projectPath,
    known: true,
    dispatches: NONE,
    revision: 0,
    read
  })
  // 第几轮派的：派工那一刻这段对话里用户已经说过几句（花名册只记时间，不记轮次）
  const batches = useMemo(
    () => model.batches.map((b) => ({ ...b, round: doc?.turns.filter((x) => x.createdAt <= b.at).length ?? 0 })),
    [model.batches, doc]
  )
  return { ...model, batches }
}

export function BotCrewPage({
  conversation: k,
  model,
  leafId,
  frameId,
  bot,
  graph,
  tools,
  actions,
  filter,
  onFilter,
  moreBelow,
  children
}: {
  conversation: BotConversationKey
  model: CrewModel
  leafId: string
  frameId?: string
  bot?: BotIdentity
  /** 协作关系图开着：怎么关、怎么去流程库 */
  graph?: { close: () => void; library: () => void }
  /** 「协作关系图」那颗图标；有没有真成员都在，放进面板标题行 */
  tools: ReactNode
  actions: (content: ReactNode) => ReactNode
  filter: CrewFilter
  onFilter: (f: CrewFilter) => void
  /** 下面的文字派工里有没有选中的那一类 */
  moreBelow: boolean
  /** 老的文字派工那一块：有真成员就排在下面、同一页滚，没有就是整页 */
  children: ReactNode
}): JSX.Element {
  const t = useT(),
    noteId = useId(),
    mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const from = useMemo(() => ({ leafId, here: () => mounted.current }), [leafId])
  const { open, layer } = useShelfFullOpen(from)
  const [problem, setProblem] = useState<AssetProblem>('missing'),
    [failed, fail] = useState(false)
  const openFile = (ref: CrewFileRef, title: string): void => {
    const say = (reason: AssetProblem): void => {
      if (!mounted.current) return
      setProblem(reason)
      fail(true)
    }
    fail(false)
    window.api.projectBots.crewFile(k, ref).then(
      (r) => {
        if (!r.ok) say('unavailable')
        else if (!r.value.ok) say(r.value.reason)
        else open({ path: r.value.value.path, title, kind: outputKindOf(r.value.value.path) })
      },
      () => say('unavailable')
    )
  }
  if (!model.batches.length)
    return (
      <>
        {actions(tools)}
        {children}
      </>
    )
  return (
    <>
      {layer}
      {graph && (
        <CrewGraphDialog
          projectId={k.projectId}
          projectPath={model.projectPath}
          bot={bot}
          batches={model.batches}
          openFile={openFile}
          onLibrary={graph.library}
          onClose={graph.close}
        />
      )}
      <MotionDisclosure open={failed} id={noteId} className="cs-reveal">
        <Notice
          tone="warn"
          role="status"
          className="cs-reveal-note"
          onDismiss={() => fail(false)}
          dismissLabel={t('chat.out.close')}
        >
          {t(openFailKey(problem))}
        </Notice>
      </MotionDisclosure>
      <div className="pbot-crew-page">
        <ShelfCrewPanel model={model} frameId={frameId} openFile={openFile} returnTo={null} actions={actions} graph={tools} filter={filter} onFilter={onFilter} moreBelow={moreBelow} />
        {children}
      </div>
    </>
  )
}
