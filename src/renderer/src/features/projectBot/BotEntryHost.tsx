import {BotPicturePicker} from './BotPicturePicker'
import {DEFAULT_BOT_PICTURE,type BotAvatarPreset} from '../../../../shared/botAvatar'
import { pngSource } from './portraitData'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MAX_BOT_PROJECT_BRIEF, type BotIdentity, type ProjectBotView, type BotOrder } from '../../../../shared/projectBot'
import { type BotConversationSummary } from '../../../../shared/botConversation'
import {seedDraft,remember,draftScope} from './conversationDrafts'
import { conversationPane, orderPane, type ProjectBotPane } from './orderPane'
import type { CliInfo } from '../../../../shared/agentChat'
import { useT } from '../../i18n'
import { useStore } from '../../store'
import { projectIdOfFrame } from '../../store/canvas/frameProjectId'
import { useFocusTrap } from '../../ui/useFocusTrap'
import { useExitGhost } from '../../ui/exitGhost'
import { isImeComposing } from '../../ui/imeEnter'
import { ChevronRightIcon, CloseIcon, FolderIcon, ListIcon, PlusIcon } from '../../ui/Icons'
import {ChatSetupBanner} from '../agentChat/ChatSetupBanner'
import {EngineSetupPanel} from '../agentChat/EngineSetupPanel'
import {useCliSetupEntries} from '../agentChat/useCliSetupEntries'
import {announceCliSetupChanged} from '../agentChat/cliSetupSignal'
import {bannerOfSetupEntry,type SetupEntry} from '../agentChat/setupEntries'
import { BotBadge, BotPortrait, localPortrait } from './BotPortrait'
import { currentBotEntry, dismissBotEntry, useBotEntry, type BotEntry } from './entry'
import { valueOf, errorKey } from './botReplies'
import './projectBot.css'

export function BotEntryHost(): JSX.Element | null {
  const entry = useBotEntry()
  return entry ? <Picker key={[entry.projectId, entry.frameId, entry.botId].join('/')} entry={entry} /> : null
}
function Picker({ entry }: { entry: BotEntry }): JSX.Element | null {
  const t = useT(),
    { projectId, frameId } = entry
  const box = useRef<HTMLElement>(null),
    cover = useRef<HTMLDivElement>(null),
    mounted = useRef(true),
    guard = useRef(false),
    picGen = useRef(0)
  const project = useStore((s) => s.projects.find((p) => p.id === projectId))
  const scopeOk = useStore((s) =>
    frameId ? projectIdOfFrame(s.canvas.frames, frameId) === projectId : s.activeProjectId === projectId
  )
  const [step, go] = useState<'pick' | 'create' | 'history'>('pick'),
    [list, setList] = useState<BotIdentity[]>([])
  const [chosen, choose] = useState<ProjectBotView | null>(null),
    [busy, setBusy] = useState(false),
    [loading, load] = useState(true),
    [refresh, bump] = useState(0)
  const [error, setError] = useState<ReturnType<typeof errorKey> | null>(null)
  const [name, rename] = useState(''),
    [mission, describe] = useState(''),
    [brief, briefly] = useState(''),
    [engine, pick] = useState('')
  const [setupFor,setSetupFor]=useState<{cli:CliInfo;from:'install'|'login'}|null>(null)
  const [preset,setPreset]=useState<BotAvatarPreset|undefined>(DEFAULT_BOT_PICTURE)
  const [pic, setPic] = useState<Uint8Array | null>(null),
    [reading, setReading] = useState(false)
  const [chats, setChats] = useState<BotConversationSummary[]>([])
  const live = () => currentBotEntry() === entry
  const shown = !!project && scopeOk
  const {clis:engines,state:engineLoad,refresh:reread,entry:eng}=useCliSetupEntries(engine,shown&&step==='create')
  useFocusTrap(box, '[data-bot-heading]', !setupFor)
  useExitGhost(() => [cover.current], { scrim: true, cardSelector: '.pbot-dialog' })
  useEffect(() => {
    if (!shown && live()) dismissBotEntry()
  }, [shown, entry])
  useEffect(
    () => {mounted.current=true;return () => {
      mounted.current=false;picGen.current++
    }},
    []
  )
  const preview = useMemo(() => (pic ? pngSource(pic) : undefined), [pic])
  useEffect(() => {
    let on = true
    load(true)
    setError(null)
    const init = async () => {
      const l = valueOf(await window.api.projectBots.list(projectId))
      const k = entry.botId && { projectId, botId: entry.botId }
      const data = k ? await getHistory(k) : null
      if (!on) return
      setList(l)
      if (entry.createIfEmpty && !data && !l.length && !entry.botId) go('create')
      if (data) {
        choose(data.bot)
        setChats(data.chats)
        go('history')
      }
    }
    init()
      .catch((e) => {
        if (on) setError(errorKey(e))
      })
      .finally(() => {
        if (on) load(false)
      })
    return () => {
      on = false
    }
  }, [entry, projectId, refresh])
  useEffect(() => {
    if(engineLoad==='ok')pick(id=>engines.some(c=>c.id===id)?id:'')
  }, [engineLoad,engines])
  useEffect(() => {
    box.current?.querySelector<HTMLElement>(step==='create'?'[name="botName"]':'[data-bot-heading]')?.focus({ preventScroll: true })
  }, [step])
  const close = () => {
    if (!guard.current) dismissBotEntry()
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (setupFor) return
      if (e.key !== 'Escape' || isImeComposing(e) || (document.querySelector('.confirm-overlay') || document.querySelector('[data-bot-picture-pop]:popover-open')) || !live()) return
      const a = document.activeElement
      if (a !== document.body && !box.current?.contains(a)) return
      e.preventDefault()
      e.stopPropagation()
      if (!guard.current) dismissBotEntry()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [entry,setupFor])
  const openSetup=(e:SetupEntry)=>{
    if(e.action&&e.action!=='use')setSetupFor({cli:e.cli,from:e.action==='install'?'install':'login'})
  }
  // 横幅只收 BannerEntry（P2c-1 任务 14）：有 setup / install 才出，和原来「eng.action 且不是 use」同一口径（bannerOfSetupEntry）
  const engBanner=bannerOfSetupEntry(eng)
  const finishSetup=()=>{
    if(mounted.current)setSetupFor(null)
    announceCliSetupChanged()
  }
  async function act(job: () => Promise<void>) {
    if (guard.current || !live() || !shown) return
    guard.current = true
    setBusy(true)
    setError(null)
    try {
      await job()
    } catch (e) {
      if (live()) setError(errorKey(e))
    } finally {
      guard.current = false
      if (live()) setBusy(false)
    }
  }
  async function getHistory(k: { projectId: string; botId: string }) {
    const [profile, history] = await Promise.all([
      window.api.projectBots.open(k),
      window.api.projectBots.conversations(k)
    ])
    return { bot: valueOf(profile), chats: valueOf(history) }
  }
  function newChat(b: BotIdentity) {
    const key = conversationPane({ projectId, botId: b.id, conversationId: crypto.randomUUID() }, true)
    if (!key) throw Error('invalid-input')
    // Seed only a newly minted conversation. History, other projects and cancelled pickers get nothing.
    if(!live())return
    seedDraft(key,entry.initialGoal)
    try { land(key,b.name) } catch(e){remember(draftScope(key),{text:''});throw e}
  }
  const select = (b: BotIdentity) =>
    act(async () => {
      const opened = valueOf(await window.api.projectBots.open({ projectId, botId: b.id }))
      if (live()) newChat(opened.identity)
    })
  const history = (b: BotIdentity) =>
    act(async () => {
      const data = await getHistory({ projectId, botId: b.id })
      if (!live()) return
      choose(data.bot)
      setChats(data.chats)
      go('history')
    })
  async function loadPic(file?: File) {
    if (!file) return
    const id = ++picGen.current
    setReading(true)
    setError(null)
    try {
      const bytes = await localPortrait(file)
      if (live() && id === picGen.current) {setPic(bytes);setPreset(undefined)}
    } catch {
      if (live() && id === picGen.current) setError('teamUi.bot.errAvatar')
    } finally {
      if (live() && id === picGen.current) setReading(false)
    }
  }
  const save = () =>
    act(async () => {
      const v = valueOf(
        await window.api.projectBots.create({
          projectId,
          name,
          mission,
          projectBrief: brief,
          coordinatorCliId: engine,
          ...(pic ? { avatarPng: pic } : {avatarPreset:preset??DEFAULT_BOT_PICTURE})
        })
      )
      window.dispatchEvent(new CustomEvent('eas-bot-created',{detail:projectId}))
      if (live()) newChat(v.identity)
    })
  function fresh() {
    setError(null)
    rename('')
    describe('')
    briefly('')
    pick('')
    ++picGen.current;setReading(false);setPic(null);setPreset(DEFAULT_BOT_PICTURE)
    go('create')
  }
  function land(key: ProjectBotPane, label: string) {
    if (!live()) return
    const s = useStore.getState()
    if ((!frameId && s.activeProjectId !== projectId) || !s.showBotPane(key, label, frameId))
      throw Error('project-not-found')
    dismissBotEntry()
  }
  const open = (r: BotOrder) =>
    act(async () => {
      const key = { projectId, botId: chosen!.identity.id, runId: r.id }
      const v = valueOf(await window.api.projectBots.readRun(key))
      const pane = orderPane(key)
      if (!pane) throw Error('invalid-input')
      land(pane, v.title)
    })
  const reopen = (c: BotConversationSummary) =>
    act(async () => {
      const pane = conversationPane(c)
      if (!pane || c.projectId !== projectId || c.botId !== chosen?.identity.id) throw Error('project-not-found')
      land(pane, c.title)
    })
  if (!shown) return null
  return createPortal(
    <><div
      ref={cover}
      data-bot-setup-suspended={!!setupFor}
      style={setupFor?{visibility:'hidden',pointerEvents:'none'}:undefined}
      className="pbot-cover"
      data-pop-scrim
      data-rp-portal=""
      data-tk-keep=""
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section
        ref={box}
        role="dialog"
        aria-modal={setupFor?undefined:true}
        aria-hidden={setupFor?true:undefined}
        aria-labelledby="pbot-heading"
        tabIndex={-1}
        className="pbot-dialog"
        data-pop="panel"
        data-bot-step={step}
      >
        <header className="pbot-top">
          <div>
            <div className="pbot-project">
              <FolderIcon size={12} />
              {project.name}
            </div>
            <h2 id="pbot-heading" data-bot-heading tabIndex={-1}>
              {t(
                step === 'pick' ? 'teamUi.bot.new' : step === 'create' ? 'teamUi.bot.create' : 'teamUi.bot.recentChats'
              )}
            </h2>
          </div>
          <button
            type="button"
            className="ui-btn ui-btn--ghost ui-btn--icon"
            aria-label={t('teamUi.bot.close')}
            disabled={busy}
            onClick={close}
          >
            <CloseIcon size={14} />
          </button>
        </header>
        <div className="pbot-scroll">
          {loading ? (
            <p role="status">{t('teamUi.bot.loading')}</p>
          ) : step === 'pick' ? (
            <>
              {list.length > 0 ? (
                <div className="pbot-stack">
                  {list.map((b) => (
                    <div key={b.id} className="pbot-choice-group">
                      <button
                        type="button"
                        className="pbot-row"
                        disabled={busy}
                        data-bot-choice={b.id}
                        onClick={() => void select(b)}
                      >
                        <BotPortrait projectId={projectId} bot={b} /><BotBadge/>
                        <span className="pbot-names">
                          <strong>{b.name}</strong>
                          {b.mission && <small>{b.mission}</small>}
                        </span>
                        <ChevronRightIcon size={16} />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="ui-btn ui-btn--ghost ui-btn--sm"
                        data-bot-history={b.id}
                        aria-label={b.name + ' · ' + t('teamUi.bot.browseHistory')}
                        onClick={() => void history(b)}
                      >
                        <ListIcon size={14} />
                        {t('teamUi.bot.recentChats')}
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                !error && (
                  <div className="pbot-empty">
                    <BotPortrait projectId={projectId} />
                    <p>{t('teamUi.bot.empty')}</p>
                  </div>
                )
              )}
              {!error && (
                <button
                  type="button"
                  className="ui-btn ui-btn--primary"
                  data-bot-create
                  disabled={busy}
                  onClick={fresh}
                >
                  <PlusIcon size={14} />
                  {t('teamUi.bot.create')}
                </button>
              )}
            </>
          ) : step === 'create' ? (
            <form
              className="pbot-stack"
              onSubmit={(e) => {
                e.preventDefault()
                if (name.trim() && engine && !reading) void save()
              }}
            >
              <div className="ba-identity"><BotPicturePicker projectId={projectId} preset={preset} preview={preview} disabled={busy}
                onSelect={v=>{++picGen.current;setReading(false);setPic(null);setPreset(v);setError(null)}} onFile={f=>void loadPic(f)}/>
              <label className="pbot-field">
                {t('teamUi.bot.name')}
                <input
                  name="botName"
                  autoComplete="off"
                  required
                  disabled={busy}
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                  maxLength={64}
                  placeholder={t('teamUi.bot.picture.nameHint')}
                />
              </label></div>
              {reading && <small role="status">{t('teamUi.bot.loading')}</small>}
              <label className="pbot-field">
                {t('teamUi.bot.engine')}
                <select
                  name="engine"
                  disabled={busy || engineLoad !== 'ok'}
                  required
                  value={engine}
                  onChange={(e) => pick(e.target.value)}
                >
                  <option value="">{t('teamUi.bot.pickEngine')}</option>
                  {engines.map((cli) => (
                    <option key={cli.id} value={cli.id}>
                      {cli.displayName}
                    </option>
                  ))}
                </select>
              </label>
              {engineLoad === 'loading' && <small role="status">{t('teamUi.bot.loading')}</small>}
              {(engineLoad === 'failed' || (engineLoad === 'ok' && !engines.length)) && (
                <p role="status">
                  {t('teamUi.bot.noEngine')}{' '}
                  <button type="button" className="ui-btn ui-btn--sm" onClick={reread}>
                    {t('teamUi.bot.retry')}
                  </button>
                </p>
              )}
              {eng&&engBanner?<ChatSetupBanner entry={engBanner} onAction={()=>openSetup(eng)}/>:eng && (
                <small className="pbot-hint" role="status">
                  {t(`teamUi.bot.engineState.${eng.state}`)}
                </small>
              )}
              <details className="pbot-details">
                <summary>{t('teamUi.bot.picture.optional')}</summary>
              <label className="pbot-field">
                {t('teamUi.bot.mission')}
                <textarea
                  name="mission"
                  rows={2}
                  maxLength={600}
                  disabled={busy}
                  value={mission}
                  onChange={(e) => describe(e.target.value)}
                />
              </label>
                <label className="pbot-field">
                  <span>{t('teamUi.bot.briefHint')}</span>
                  <textarea
                    name="brief"
                    rows={2}
                    maxLength={MAX_BOT_PROJECT_BRIEF}
                    disabled={busy}
                    value={brief}
                    onChange={(e) => briefly(e.target.value)}
                  />
                </label>
              </details>
              <div className="pbot-actions">
                <button
                  type="button"
                  className="ui-btn ui-btn--ghost"
                  disabled={busy || reading}
                  onClick={() => {
                    go('pick')
                    setError(null)
                  }}
                >
                  {t('teamUi.bot.back')}
                </button>
                <button
                  className="ui-btn ui-btn--primary"
                  type="submit"
                  disabled={busy || reading || !name.trim() || !engine || engineLoad !== 'ok'}
                >
                  {t('teamUi.bot.save')}
                </button>
              </div>
            </form>
          ) : (
            chosen && (
              <>
                <div className="pbot-heading">
                  <BotPortrait projectId={projectId} bot={chosen.identity} />
                  <div className="pbot-names">
                    <small>{t('teamUi.bot.coordinator')}</small>
                    <strong>{chosen.identity.name}</strong>
                  </div>
                  <button
                    type="button"
                    className="ui-btn ui-btn--sm ui-btn--ghost"
                    disabled={busy}
                    onClick={() => {
                      go('pick')
                      setError(null)
                    }}
                  >
                    {t('teamUi.bot.change')}
                  </button>
                </div>
                <div className="pbot-stack pbot-history">
                  <h3>{t('teamUi.bot.recentChats')}</h3>
                  {!chats.length && <small>{t('teamUi.bot.noRecent')}</small>}
                  {chats.map((c) => (
                    <button
                      type="button"
                      key={c.conversationId}
                      className="pbot-row"
                      disabled={busy}
                      data-bot-chat-reopen={c.conversationId}
                      onClick={() => void reopen(c)}
                    >
                      <ListIcon size={16} />
                      <span className="pbot-names">
                        <strong>{c.title}</strong>
                      </span>
                      <ChevronRightIcon size={14} />
                    </button>
                  ))}
                </div>
                {chosen.runs.length > 0 && (
                  <div className="pbot-stack pbot-history">
                    <h3>{t('teamUi.bot.legacyOrders')}</h3>
                    {chosen.runs.map((r) => (
                      <button
                        type="button"
                        className="pbot-row"
                        key={r.id}
                        data-bot-reopen={r.id}
                        disabled={busy}
                        onClick={() => void open(r)}
                      >
                        <ListIcon size={16} />
                        <span className="pbot-names">
                          <strong>{r.title}</strong>
                        </span>
                        <ChevronRightIcon size={14} />
                      </button>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  className="ui-btn ui-btn--primary"
                  disabled={busy}
                  data-bot-start-chat
                  onClick={() => void act(async () => newChat(chosen.identity))}
                >
                  <PlusIcon size={14} />
                  {t('teamUi.bot.startChat')}
                </button>
              </>
            )
          )}
          {error && (
            <p role="alert" className="pbot-error">
              {t(error)}{' '}
              {step === 'pick' && (
                <button type="button" className="ui-btn ui-btn--sm" disabled={busy} onClick={() => bump((n) => n + 1)}>
                  {t('teamUi.bot.retry')}
                </button>
              )}
            </p>
          )}
        </div>
      </section>
    </div>{setupFor&&<EngineSetupPanel cli={setupFor.cli} from={setupFor.from} autoStart={false}
      onDone={finishSetup} onCancel={finishSetup}/>}</>,
    document.body
  )
}
