import type { CSSProperties } from 'react'
import type { SessionBrief } from '../../../../shared/agentChat.ts'
import { agentDisplayName } from '../../../../shared/agentDisplayName.ts'
import { chatRowTime } from '../../../../shared/chatRowTime.ts'
import { lastAskOf } from '../../../../shared/chatTitle.ts'
import { spaceOfProject } from '../../../../shared/spaces.ts'
import type { AgentRole } from '../../../../shared/types'
import { useLang, useT } from '../../i18n.ts'
import { roleText } from '../../roleText'
import { useStore } from '../../store'
import { spaceName } from '../../store/spacesSlice'
import { fmtChatRowTime } from '../../ui/ConversationRow'
import { useRequest } from '../../ui/effects.ts'
import { chatRowMetaOf } from '../agentChat/chatRowMeta.ts'
import { chatTitleFrom } from '../agentChat/chatTitle.ts'
import { useChatTitles } from '../agentChat/chatTitles.ts'
import { BotIdentityMark } from '../projectBot/BotPortrait'
import { recentRows, type RecentChat, type RecentHistory } from '../status/recentDone.ts'
import { chatBusy, openChatsOf, useRecentChats } from '../status/recentStore.ts'
import { StatusDango } from '../status/StatusDango'
import { useNowTick } from '../team/useTeamBriefs'
import { openRecent } from './openRecent.ts'
import { StatusRowFace } from './statusRowMeta.tsx'

/** Bot 对话不在普通存档里，单独读它的最后一次提问；读不到就不给悬停 */
async function botAsk(key: NonNullable<RecentChat['bot']>): Promise<string | null> {
  const live = await window.api.projectBots.readToolConversation(key).catch(() => null)
  const asked = live?.ok ? lastAskOf((live.value?.view.turns ?? []).flatMap((t) => (t.role === 'user' ? [t.text] : []))) : null
  if (asked) return asked
  const doc = await window.api.projectBots.readConversation(key).catch(() => null)
  return doc?.ok ? lastAskOf((doc.value?.turns ?? []).map((t) => t.text)) : null
}

export function RecentChats({ live, briefs, cardOf, still, onClose }: {
  live: ReadonlyMap<string, { cli?: string; model?: string }>; briefs: readonly SessionBrief[] | null
  cardOf: (roleId: string | undefined | null) => AgentRole | undefined; still: boolean; onClose: () => void
}): JSX.Element {
  const tr = useT(), lang = useLang(), now = useNowTick(60_000), titles = useChatTitles(), saved = useRecentChats()
  // 逐字段订阅：整个 store 一变就重画的话，别的对话每蹦一个字这里都要重算
  const projects = useStore((s) => s.projects), spaces = useStore((s) => s.spaces)
  const tabs = useStore((s) => s.tabs), canvas = useStore((s) => s.canvas), attention = useStore((s) => s.attentionPtys)
  const runningPtys = useStore((s) => s.runningPtys), ptyAsking = useStore((s) => s.ptyAsking), ptyApproval = useStore((s) => s.ptyApproval)
  const read = useRequest(projects.map((p) => `${p.id}:${p.path}`).join('|'), async (): Promise<RecentHistory[]> =>
    (await Promise.all(projects.map((p) => window.api.agentChat.listHistory(p.path, '').then((l) => l.map((h) => ({
      projectId: p.id, leafId: h.leafId, savedAt: h.savedAt, title: chatTitleFrom(h.preview) ?? '', resumeCli: h.resumeCli, lastAsk: h.lastAsk
    })))))).flat())
  const open = openChatsOf({ tabs, canvas }), byKey = new Map(open.map((c) => [c.key, c])), hist = new Map(read.data?.map((h) => [h.leafId, h]))
  const rows = recentRows({ saved, open, history: read.data ?? null, projects: new Set(projects.map((p) => p.id)), busy: (id) => chatBusy({ runningPtys, ptyAsking, ptyApproval }, id) })
  const bots = rows.flatMap((r) => (r.bot ? [{ key: r.key, bot: r.bot, at: r.at }] : []))
  const botAsks = useRequest(bots.map((b) => `${b.key}:${b.at}`).join('|') || null, async () => new Map(await Promise.all(bots.map(async (b) => [b.key, await botAsk(b.bot)] as const))))
  if (!rows.length) return <div className="sp-recent-none">{read.loading ? tr('status.recent.loading') : tr('status.recent.none')}</div>
  return (
    <div className="sp-status-list" data-testid="sp-recent">
      {rows.map((r, i) => {
        const c = byKey.get(r.key), project = projects.find((p) => p.id === r.projectId)!
        const title = c?.name || (c && titles.get(c.leafId)) || r.title || hist.get(r.key)?.title || tr('status.machine.aiChat')
        const space = spaces.find((x) => x.id === spaceOfProject(project, spaces))
        const meta = c && chatRowMetaOf({ leafId: c.leafId, sessionId: c.taskId, paneCli: c.paneCli, resumeCli: c.resumeCli, live, briefs })
        const cli = meta?.cli ?? r.cli, card = r.bot ? undefined : cardOf(c?.roleId ?? r.roleId)
        // 标题只写名称；title（内容摘要）留给重新打开时用
        const name = (c ? c.name : r.name) || (r.bot ? title : (card && roleText(card, 'name')) || (cli && agentDisplayName(cli))) || tr('status.machine.aiChat')
        const ask = r.bot ? botAsks.data?.get(r.key) : hist.get(r.key)?.lastAsk
        const state = c?.taskId && attention.includes(c.taskId) ? 'done' : 'idle'
        const l2 = [r.bot ? tr('teamUi.bot.picture.badge') : '', project.name.trim() === name.trim() ? '' : project.name, space && space.id !== canvas.activeSpaceId ? tr('spaces.status.goTo', { space: spaceName(space) }) : ''].filter(Boolean).join(' · ')
        return (
          <div key={r.key} className="sp-sgroup"><div className="sp-sgroup-in">
            <div className="sp-srow-wrap" data-s={state} data-pop-item style={{ '--i': i } as CSSProperties}>
              <i className="sp-fx" aria-hidden="true" />
              <button className="sp-srow" data-recent={r.key} {...(ask ? { 'data-tip': tr('status.recent.lastAsk', { text: ask }), 'data-tip-prose': '' } : {})} onClick={() => { void openRecent({ ...r, title }, tr); onClose() }}>
                {r.bot ? <span className="sp-status-bot"><BotIdentityMark projectId={r.bot.projectId} botId={r.bot.botId} showBadge={false} framePortrait={(face) => <StatusDango state={state} portrait={face} />} /></span> : <StatusDango state={state} />}
                <span className="sp-srow-tx">
                  <span className="sp-srow-l1">
                    {!r.bot && <StatusRowFace cli={cli} card={card} model={meta?.model} still={still} />}
                    <span className="sp-srow-term">{name}</span>
                  </span>
                  {l2 && <span className="sp-srow-l2">{l2}</span>}
                </span>
                <span className="sp-recent-at">{fmtChatRowTime(chatRowTime(r.at, now), tr, lang)}</span>
              </button>
            </div>
          </div></div>
        )
      })}
    </div>
  )
}
