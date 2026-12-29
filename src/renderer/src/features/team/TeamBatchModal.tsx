import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../../store'
import { ClockIcon, FolderIcon, GitBranchIcon, InfoIcon, WarnIcon } from '../../ui/Icons'
import { useT, t } from '../../i18n.ts'
import { perfBudgets } from '../../perfTierLive'
import {
  currentBatchRequest,
  markAsking,
  resolveBatchRequest,
  subscribeBatchRequest
} from './batchRequest'
import { slotPlan } from './teamCli'
import './team.css'
import { roleText } from '../../roleText'
import { usePluginRoles } from './pluginRoles'
import { PopExit } from '../../ui/PopExit'
import { useFocusTrap } from '../../ui/useFocusTrap'
import { agentDisplayName } from '../../../../shared/agentDisplayName.ts'
import { RoleFace } from '../../ui/mascot/RoleFace'
import { roleFaceOf } from '../../ui/mascot/roleFaceOf.ts'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import { modelBadgeLabel, rowModelText } from '../../../../shared/modelBadge.ts'
import { BotPortrait } from '../projectBot/BotPortrait'
import { useRowIdentity } from '../projectBot/botAppearanceCache'
import type { BatchRequest } from './batchRequest'
import { closeProjectBoard } from './openProjectBoard'

/** 项目 Bot 派的：写明是哪个 Bot、它用哪家什么模型，别让用户以为是普通对话。模型名的写法同对话行（chatRowMeta） */
function BotFlag({ bot, engine }: { bot: NonNullable<BatchRequest['bot']>; engine: BatchRequest['botEngine'] }): JSX.Element {
  const tr = useT()
  const me = useRowIdentity(bot.projectId, bot.botId)
  const model = rowModelText(modelBadgeLabel({ selectedLabel: undefined, actualId: engine?.model, pending: false, fallback: '' }))
  return (
    <span className="tbm-bot" data-testid="tbm-bot" tabIndex={engine ? 0 : undefined} data-tip={engine && [agentDisplayName(engine.cli), model].filter(Boolean).join(' · ')}>
      <BotPortrait projectId={bot.projectId} bot={me} loading={!me} />
      <b dir="auto">{me?.name ?? tr('teamUi.bot.coordinator')}</b>
    </span>
  )
}
/** 名字后面的一枚图标：字在悬停里，读屏念同一句 */
function Fact({ tip, children, ...rest }: { tip: string; children: ReactNode; [data: `data-${string}`]: string | undefined }): JSX.Element {
  return <span className="tbm-fact" role="img" tabIndex={0} aria-label={tip} data-tip={tip} {...rest}>{children}</span>
}

/** 粗糙的价格换算，只为给一个量级感。**不追求准** ——
 *  方案里定的原则：与其显示一个精心计算但错的数字，不如显示一个粗糙但真实的。 */
function roughCost(tokens: number): string {
  const usd = (tokens / 1000) * 0.02
  return usd < 0.1 ? '<$0.1' : t('teamUi.batch.costApprox', { usd: usd.toFixed(1) })
}

/** 盖在别的弹窗上面时（看板里「加一个下级」之后）把焦点接过来：底下那个弹窗把 Tab 圈在自己里面，键盘到不了这张卡。
 *  平时弹出来不抢焦点 —— 用户多半正在输入框里打字。落在第一个能落的（说明图标），不落在「开工」上：随手一下回车不能把人派出去 */
function FocusOverDialog({ box }: { box: RefObject<HTMLElement> }): JSX.Element | null {
  const [over] = useState(() => !!document.activeElement?.closest('[aria-modal="true"]'))
  return over ? <FocusHere box={box} /> : null
}
function FocusHere({ box }: { box: RefObject<HTMLElement> }): null {
  useFocusTrap(box)
  return null
}

export function TeamBatchHost(): JSX.Element | null {
  const tr = useT()
  const box = useRef<HTMLDivElement>(null)
  const req = useSyncExternalStore(subscribeBatchRequest, currentBatchRequest)
  const stored = useStore((s) => s.roles)
  // 插件岗位（P3 T35）现取现合；合并写在组件里，别写进 store 选择器（每次返回新数组 = 无限重渲染）
  const pluginRoles = usePluginRoles()
  const roles = useMemo(() => [...stored, ...pluginRoles], [stored, pluginRoles])
  const lead = req?.lead, asking = tr('teamUi.batch.asking')
  useEffect(() => (lead ? markAsking(useStore, lead, asking) : undefined), [lead, asking])
  if (!req) return null
  const { spec, cwd } = req
  const slots = slotPlan(req.picks ?? [], perfBudgets().sessionLive, req.liveSessions ?? 0)
  // 项目 Bot 的队伍：每次派人都要点头，没有「额度内不再问」这回事，所以钱只写预估、不写上限
  const botCrew = req.botCrew === true
  const cliName = (c: string): string => agentDisplayName(c)
  const cardOf = (id?: string): (typeof roles)[number] | undefined => roles.find((x) => x.id === id)
  type Agent = (typeof spec.agents)[number]
  const cardName = (a: Agent): string => { const c = cardOf(a.roleId); return c ? roleText(c, 'name') : a.role }
  // 只写岗位名；同一个岗位派了两位，才把派活时起的代号带上，分得清
  const titleOf = (a: Agent): string => { const n = cardName(a); return n !== a.role && spec.agents.some((x) => x !== a && cardName(x) === n) ? `${n} · ${a.role}` : n }
  const nameOf = (role: string): string => { const a = spec.agents.find((x) => x.role === role); return a ? titleOf(a) : role }

  return createPortal(
    <PopExit><div className="tbm-mask" data-rp-portal="">
      <div ref={box} className="tbm" role="dialog" aria-modal="true" tabIndex={-1}>
        <FocusOverDialog box={box} />
        <div className="tbm-flag">
          {req.bot ? <BotFlag bot={req.bot} engine={req.botEngine} /> : <i className="tbm-flag-dot" aria-hidden="true" />}
          <span data-testid="tbm-count">{tr(req.bot ? 'teamUi.batch.botFlag' : 'teamUi.batch.flag', { n: spec.agents.length })}</span>
          <span className="tm-info" tabIndex={0} role="img" aria-label={tr('teamUi.batch.flagTip')} data-tip={tr('teamUi.batch.flagTip')}><InfoIcon size={12} /></span>
          <span className="tbm-cwd" data-tip={cwd}><FolderIcon size={12} />{cwd.split('/').filter(Boolean).pop() ?? cwd}</span>
        </div>

        {/* 规矩 2：AI 的原话原样摆着。React 默认转义，不要改成 innerHTML */}
        <div className="tbm-goal">{spec.goal}</div>
        <div className="tbm-list">
          {spec.agents.map((a, i) => {
            const pick = req.picks?.[i]
            const miss = pick?.skipped[0]
            const place = req.places?.[i]
            const model = req.models?.[i]
            return (
              <div className="ui-card ui-card--sub tbm-row" data-place={place} data-role={a.role} key={a.role}>
                <span className="tbm-av" aria-hidden="true"><RoleFace {...roleFaceOf(cardOf(a.roleId))} /></span>
                <span className="tbm-task">
                  <span className="tbm-head">
                    <span className="tbm-role" data-tip={titleOf(a) === a.role ? undefined : tr('teamUi.batch.alias', { who: a.role })}>{titleOf(a)}</span>
                    {/* 开工后它在哪干活（派活那一刻定的，shared/teamPlacement.ts），叫法跟角色编辑器的「起会话时」同一套 */}
                    {place && (place === 'main-not-git'
                      ? <span className="tbm-place" data-testid="tbm-place" data-place={place} tabIndex={0} data-tip={tr(`teamUi.batch.placeTip.${place}`)}><WarnIcon size={12} />{tr(`teamUi.batch.place.${place}`)}</span>
                      : <Fact tip={tr(`teamUi.batch.place.${place}`) + '\n' + tr(`teamUi.batch.placeTip.${place}`)} data-testid="tbm-place" data-place={place}>{place === 'tree' ? <GitBranchIcon size={14} /> : <FolderIcon size={14} />}</Fact>)}
                    {a.after?.length ? (
                      <Fact tip={tr('teamUi.batch.after', { who: a.after.map(nameOf).join(' / ') })} data-testid="tbm-after" data-after={a.after.join(' ')}>
                        <ClockIcon size={14} />{a.after.map((r) => <RoleFace key={r} {...roleFaceOf(cardOf(spec.agents.find((x) => x.role === r)?.roleId))} size={14} />)}
                      </Fact>
                    ) : null}
                    {pick?.cli && (
                      <Fact tip={[[cliName(pick.cli), model && rowModelText(model)].filter(Boolean).join(' · '), pick.source && tr('teamUi.batch.srcTip', { src: tr(`teamUi.batch.src.${pick.source}`) })].filter(Boolean).join('\n')} data-testid="tbm-cli" data-cli={pick.cli}>
                        <CliBrandIcon cliId={pick.cli} size={14} radius={2} />
                      </Fact>
                    )}
                  </span>
                  {/* 任务原文（规矩 2，不截断）：里面写着的代号，对得上名字悬停里的那个 */}
                  <span className="tbm-text" dir="auto">{a.task}</span>
                  {miss && pick?.cli && (
                    <span className="tbm-why" data-testid="tbm-why">
                      {tr(`teamUi.batch.why.${miss.state}`, { want: cliName(miss.cli), got: cliName(pick.cli) })}
                      {(miss.state === 'missing' || miss.state === 'logged-out') && (
                        <button
                          className="ui-btn ui-btn--sm ui-btn--ghost"
                          onClick={() => {
                            closeProjectBoard() // 设置页在看板下面：在看板里派的人，不先收起来就看不见设置开了
                            window.dispatchEvent(new CustomEvent('eas:open-settings', { detail: { tab: 'ai' } }))
                          }}
                        >
                          {tr(miss.state === 'missing' ? 'teamUi.batch.fixInstall' : 'teamUi.batch.fixLogin')}
                        </button>
                      )}
                    </span>
                  )}
                </span>
              </div>
            )
          })}
        </div>

        {req.memberAsk && (
          <div className="tbm-ask" data-testid="tbm-member-ask">{tr('teamUi.batch.memberAsk', { who: req.memberAsk.who, why: tr(`teamUi.batch.whyAsk.${req.memberAsk.why}`) })}</div>
        )}
        {/* 没提交的改动成员看不到：点头之前就得知道，不然派出去的人是照旧代码改的 */}
        {!!req.uncommitted && (
          <div className="tbm-cap" role="note" data-testid="tbm-uncommitted">
            <WarnIcon size={14} />{tr('teamUi.batch.uncommitted', { n: req.uncommitted })}
            <span className="tm-info" tabIndex={0} role="img" aria-label={tr('teamUi.batch.uncommittedTip')} data-tip={tr('teamUi.batch.uncommittedTip')}><InfoIcon size={12} /></span>
          </div>
        )}
        {/* AI 给了用量估计才有这一行；规矩 3：常驻写明是 AI 估的，「不封顶、面板显示真实累计」在悬停里 */}
        {spec.estimateTokens ? (
          <div className="tbm-est">
            <span className="tbm-est-num" tabIndex={0} data-tip={tr('teamUi.batch.estimateHint')}>
              {tr('teamUi.batch.estimate', { k: Math.round(spec.estimateTokens / 1000), cost: roughCost(spec.estimateTokens) })}
            </span>
            <span className="tbm-est-hint">{tr('teamUi.batch.aiEst')}</span>
          </div>
        ) : null}

        {slots.queued > 0 && (
          <div className="tbm-cap" role="note" data-testid="tbm-cap">
            {tr('teamUi.batch.queueHint', { n: slots.queued })}
            <span className="tbm-slots" data-testid="tbm-slots">{tr('teamUi.batch.slots', { cap: perfBudgets().sessionLive, used: req.liveSessions ?? 0 })}</span>
          </div>
        )}

        {/* 底栏：左边是你点头批出去的预算上限，右边两个按钮 */}
        <div className="tbm-btns">
          {req.budget && (
            <div className="tbm-budget" data-testid="tbm-budget">
              <b>{botCrew
                ? tr('teamUi.batch.estBot', { total: (req.budget.total - req.budget.allowance).toFixed(2) })
                : tr('teamUi.batch.budget', { total: req.budget.total.toFixed(2) })}</b>
              {!botCrew && req.budget.allowance > 0 && tr('teamUi.batch.budgetAllowance', { allowance: req.budget.allowance.toFixed(2) })}
              <span className="tm-info" tabIndex={0} role="img" aria-label={tr(botCrew ? 'teamUi.batch.estBotHint' : 'teamUi.batch.budgetHint')} data-tip={tr(botCrew ? 'teamUi.batch.estBotHint' : 'teamUi.batch.budgetHint')}><InfoIcon size={12} /></span>
            </div>
          )}
          <button className="tbm-ghost ui-btn" onClick={() => resolveBatchRequest({ go: false })}>
            {tr('teamUi.batch.cancel')}
          </button>
          <button className="tbm-primary ui-btn ui-btn--primary" data-tip={tr(botCrew ? 'teamUi.batch.footBot' : 'teamUi.batch.foot')} onClick={() => resolveBatchRequest({ go: true })}>
            {tr('teamUi.batch.go')}
          </button>
        </div>
      </div>
    </div></PopExit>,
    document.body
  )
}
