import { ProjectStartCard, StartChoiceContents } from './ProjectStartCard'
import { projectStartTarget } from './projectStartScope'
import { showBotEntry } from '../projectBot/entry'
import { useT } from '../../i18n.ts'
import { FrameBotEntryButton } from '../projectBot/FrameBotEntryButton'

import { useEffect, useRef, useState } from 'react'
import { useStore } from '../../store'
import type { CliInfo } from '../../../../shared/agentChat'
import type { OmpStatus } from '../../../../shared/ompSetup'
import type { I18nKey } from '../../../../shared/i18n/index.ts'
import type { ScenarioPack } from '../../../../shared/scenarioTaxonomy'
import { moreAgents, startChoices } from './startChoices.ts'
import { startCliList } from './startCliList.ts'
import { StartMoreAgents } from './StartMoreAgents'
import { CLI_SETUP_CHANGED } from '../agentChat/cliSetupSignal'
import { startChoicePresentation } from './startChoicePresentation.ts'
import { fullyInView } from '../../store/canvas/inView.ts'
import { STARTER_CHAT, starterCamera } from '../../store/canvas/starterCamera'
import { TerminalIcon, ChevronDownIcon } from '../../ui/Icons'
import { CliBrandIcon } from '../../ui/CliBrandIcon'

/** 点完把新模块取进画面（首启 A 期 F2）：拿 leafId 反查刚落下的节点，**不完全可见才取景**——
 *  本来就全在画面里时镜头一动不动。只在画布这一侧做：`StartOptions` 分屏也在用，那边没有镜头。 */
function revealBorn(frameId: string, leafId: string | undefined): void {
  if (!leafId) return
  const s = useStore.getState()
  const f = s.canvas.frames.find((x) => x.id === frameId)
  const n = f?.nodes.find((x) => x.leafId === leafId)
  if (!f || !n) return
  const el = document.querySelector('.canvas-viewport') as HTMLElement | null
  const view = { w: el?.clientWidth ?? 0, h: el?.clientHeight ?? 0 }
  // 节点 x/y 相对 Frame，先加 Frame 原点换成世界坐标
  if (fullyInView({ x: f.x + n.x, y: f.y + n.y, w: n.w, h: n.h }, s.canvas.viewport, view)) return
  s.focusCanvasNode(frameId, n.id, { fit: true })
}

/** 起步项目且 Frame 里还没有节点 —— 这时点出来的是「起步项目的第一个对话」（设计稿 4.4：一律 560×640，镜头按对话 ＋ 22 ＋ 480 取景一次） */
export function isStarterFirstChat(frame: { nodes: unknown[] }, project: { builtin?: 'starter' } | undefined): boolean {
  return project?.builtin === 'starter' && frame.nodes.length === 0
}

/** 起步项目第一个对话落下之后取景一次（替代 revealBorn）：和首启落地同一个 starterCamera，节点坐标加 Frame 原点换成世界坐标。
 *  这是用户点出来的一次，不碰「AI 不抢镜头」 */
function frameStarter(frameId: string, leafId: string | undefined): void {
  if (!leafId) return
  const s = useStore.getState()
  const f = s.canvas.frames.find((x) => x.id === frameId)
  const n = f?.nodes.find((x) => x.leafId === leafId)
  if (!f || !n) return
  const el = document.querySelector('.canvas-viewport') as HTMLElement | null
  const view = { w: el?.clientWidth || window.innerWidth, h: el?.clientHeight || window.innerHeight }
  s.setViewport(starterCamera({ x: f.x + n.x, y: f.y + n.y, w: n.w, h: n.h }, view, s.canvas.viewport.scale))
}

export function FrameStart({ frameId }: { frameId: string }): JSX.Element | null {
  const addAgentNode = useStore((s) => s.addAgentNode)
  const addTerminalNode = useStore((s) => s.addTerminalNode)
  return (
    <StartOptions
      botFrameId={frameId}
      onStart={(cli, scenarioPackId) => {
        // 点下去那一刻判（之后节点就落进来了）；终端按钮不收窄
        const s = useStore.getState()
        const frame = s.canvas.frames.find((x) => x.id === frameId)
        // 只认顶层项目 Frame：子 Frame 是文件夹分组，不是「起步项目的第一个对话」
        const starter = isStarterFirstChat(frame ?? { nodes: [{}] }, frame && !frame.parentId ? s.projects.find((p) => p.id === frame.projectId) : undefined)
        // handPicked：这一下算用户亲手选中（P2c-1 任务 16，用户定 U3）——点的那家没配好时对话直接弹它的配置。
        // 跟着建面板的参数走，面板一建出来标记就在；别挪进 .then（AgentChatView 挂载可能抢在 .then 之前）
        // 没指定哪家（项目起始页「新建对话」）就不算亲手选中：用上次那家，没配好也不自动弹配置
        return starter
          ? addAgentNode(frameId, { cli, scenarioPackId, manualRoleChoice: true, ...(cli ? { handPicked: true as const } : {}), nodeSize: { ...STARTER_CHAT } }).then((leafId) => { frameStarter(frameId, leafId); return leafId })
          : addAgentNode(frameId, { cli, scenarioPackId, manualRoleChoice: true, ...(cli ? { handPicked: true as const } : {}) }).then((leafId) => { revealBorn(frameId, leafId); return leafId })
      }}
      onTerminal={() => addTerminalNode(frameId).then((leafId) => { revealBorn(frameId, leafId); return leafId })}
    />
  )
}

/** Shared launch UI; caller owns canvas-vs-split placement. No mode switching here. */
export function StartOptions({ onStart, onTerminal, title, terminalLabel, botFrameId, splitProjectId }: {
  botFrameId?: string
  splitProjectId?: string | null
  /** cli 不传 = 不指定，由对话按上次用的那家挑（项目起始页「新建对话」） */
  onStart: (cli?: string, scenarioPackId?: string) => Promise<unknown>
  onTerminal: () => Promise<unknown>
  title?: string
  terminalLabel?: string
}): JSX.Element | null {
  const tr = useT()
  // Scope to the actual top-level project, never the neighbouring active Frame. Folder Frames
  // and split projects with existing panes retain the established CLI launch surface.
  const project = useStore(s => projectStartTarget(s.canvas.frames, s.projects, s.tabs, s.activeProjectId,
    {frameId:botFrameId, splitId:splitProjectId}))
  const home = !!project
  const [clis, setClis] = useState<CliInfo[] | null>(null)
  const [omp, setOmp] = useState<OmpStatus | null>(null)
  /** 「限定这次对话的技能范围」整块**默认收起** —— 多数会话不需要选场景包，
   *  三颗 AI 按钮才是主路，这块是给想省上下文的人留的逃生口（同终端按钮的克制思路）。 */
  const [scopeOpen, setScopeOpen] = useState(false)
  /** 场景包清单（默认包 + 自定义包合一），只在用户第一次展开这块时才拉 ——
   *  不像 CLI 清单（startCliList.ts，整个应用共用一份、一挂上就要用）那样先拉好：空 Frame 常见、多数人不会点开这个逃生口，
   *  没必要让每个空 Frame 都去起一次 IPC。null = 还没拉过。 */
  const [packs, setPacks] = useState<ScenarioPack[] | null>(null)
  const [packsErr, setPacksErr] = useState(false)
  /** 重试计数器。**单靠 `setPacks(null)` 点不动**——走到错误分支时 `packs` 本来就已经是
   *  `null`（下面那个 `useEffect` 只在 `catch` 里置 `packsErr`，没碰 `packs`），把一个值设成
   *  它本来就有的值不会触发 state 变化、更不会让依赖 `[scopeOpen, packs, reloadTick]` 的
   *  `useEffect` 重跑——点「重试」什么都不会发生，终审 Important#2。每点一次重试就 +1，
   *  依赖数组认它变了就重新发一次 `Promise.all([listDefault(), listCustom()])`。 */
  const [reloadTick, setReloadTick] = useState(0)
  /** 选中的场景包 id；undefined = 不限定（默认，等价于「不传 scenarioPackId」） */
  const [selectedPackId, setSelectedPackId] = useState<string | undefined>(undefined)
  /** claude / codex 各自登没登录。**值是三态**：`true` 已登、`false` 没登、
   *  `undefined` 还没探到或读不到 —— 后两者说的话完全不同（`CliAuthState.status`
   *  的注释：读不到说明我们跟 CLI 脱节了，推人去重登只会白走一趟），
   *  所以这里不把 null 折成 false。 */
  const [auth, setAuth] = useState<Record<string, boolean | undefined>>({})
  /** 正在建节点。**防连点** —— 建节点是异步的，连点两下会开出两个模块。 */
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  // 光环那圈扫光是 infinite transform 动画。画布上每个空 Frame 一排三颗，25 个 Frame 就是几十个
  // 一直转的动画 —— 2026-09-14 实测正式版空闲时 9 个全在视口外照转，每 4 秒 480 次样式重算。
  // 出视口就打上 data-offscreen，CSS 把动画 paused（和 hover 停转用的是同一个属性，见 canvas.css）。
  // 用 IntersectionObserver 而不是读 store 的视口：它认 transform 后的真实位置，且只在进出边界时回调。
  useEffect(() => {
    const el = rootRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) delete el.dataset.offscreen
      else el.dataset.offscreen = '1'
    })
    io.observe(el)
    return () => io.disconnect()
  }, [clis, home])

  useEffect(() => {
    let alive = true
    if (home) return
    // 清单整个应用一份、跟着变化走（startCliList.ts）：读失败不留着，装好了会重取
    const offClis = startCliList.watch(setClis)
    // 随包那个（omp）的「配好了没有」不看登录态，看它自己那套四档状态机。
    // 拿不到就当没配好判据不明，startChoices 收到 undefined 会按就绪显示。
    const pullOmp = (): void => { void window.api.omp.status().then((s) => alive && setOmp(s)) }
    pullOmp()
    // `omp:status` 不等探测（拿缓存立刻回答），背景刷出新结果时主进程推一下，这里再拉一次。
    // 不订阅也不会错（值是乐观回退的），只是要等下一次挂载才跟上
    const offOmp = window.api.omp.onStatusChanged?.(pullOmp)
    const pullAuth = (): void => {
      for (const id of ['claude', 'codex'] as const) {
        void window.api.cliAuth
          .check(id)
          // status 为 null = 读不到 → 留 undefined，按就绪显示（首启确认之前的「还没查」也是 null，同样按就绪）
          .then((st) => alive && setAuth((cur) => ({ ...cur, [id]: st.status?.loggedIn })))
          .catch(() => undefined)
      }
    }
    pullAuth()
    // 「配置变了」（装好 / 登录好 / 首启确认之后，cliSetupSignal）：重查。确认之前主进程回的是「还没查」，不能一直按那份显示（修订 1）
    // 清单也作废重取：几十个空 Frame 各自听到的是同一个事件，按事件只取一次
    const pull = (e: Event): void => { startCliList.changed(e); pullOmp(); pullAuth() }
    window.addEventListener(CLI_SETUP_CHANGED, pull)
    return () => {
      alive = false; offClis(); offOmp?.()
      window.removeEventListener(CLI_SETUP_CHANGED, pull)
    }
  }, [home])

  // 场景包清单：第一次展开才拉，拉过一次就不再重拉（除非这一轮失败，允许用户再点一次重试）。
  useEffect(() => {
    if (!scopeOpen || packs !== null) return
    let alive = true
    setPacksErr(false)
    void Promise.all([window.api.scenarioPacks.listDefault(), window.api.scenarioPacks.listCustom()])
      .then(([d, c]) => { if (alive) setPacks([...d, ...c]) })
      .catch(() => { if (alive) setPacksErr(true) })
    return () => {
      alive = false
    }
  }, [scopeOpen, packs, reloadTick])

  /** 场景包的名字/简介：默认包存的是词典键，自定义包存的是用户自己输入的原文——
   *  同 skillLibrary/SkillSceneTab.tsx 的写法，查不到的键原样返回。 */
  const packText = (s: string): string => tr(s as I18nKey)

  const choices = startChoices(clis ?? [], (c) =>
    // 随包那个（omp）的「配好了没有」不看登录态 —— 它随包分发、探测必过，
    // 真正的判据是它自己那套四档状态机（选服务商 → 登录 → 选模型 → ready）。
    // 拿 available 判它会得出「一直可用」，而用户点进去撞到的是选服务商那一屏。
    c.bundled ? (omp ? omp.step.k === 'ready' : undefined) : auth[c.id]
  )

  const start = (cli?: string): void => {
    if (busy) return
    setError(''); setBusy(true)
    void onStart(cli, selectedPackId || undefined).catch(() => setError(tr('canvas.start.createFailed'))).finally(() => setBusy(false))
  }

  const openTerminal = () => {
    if (busy) return
    setError(''); setBusy(true)
    void onTerminal().catch(() => setError(tr('canvas.start.createFailed'))).finally(() => setBusy(false))
  }
  if (home && project) return <div ref={rootRef} className="project-start-shell"><ProjectStartCard name={project.name}
    onChat={() => start()} onTerminal={openTerminal} busy={busy} error={error} menuHint={!!botFrameId}
    botAction={botFrameId ? <FrameBotEntryButton frameId={botFrameId} placement="canvas-empty" disabled={busy} asChoice/> :
      <button type="button" className="project-start-choice" data-bot-entry="split-empty" aria-haspopup="dialog" disabled={busy} data-tip={tr('teamUi.bot.start.botHelp')}
        onClick={() => { const s = useStore.getState(); if (s.activeProjectId === project.id && s.projects.some(p => p.id === project.id)) showBotEntry({projectId:project.id, createIfEmpty:true}) }}>
        <StartChoiceContents bot/></button>}/></div>
  return (
    <div className="cframe-start" ref={rootRef}>
      <div className="cframe-start-hd">{title ?? tr('canvas.start.pickAi')}</div>
      {!clis && <div role="status">{tr('canvas.start.checking')}</div>}
      {clis && !choices.length && <div role="status">{tr('canvas.start.listUnavailable')}</div>}
      <div className="cframe-start-row">
        {choices.map(({ cli, state }) => {
          const { name, tip } = startChoicePresentation(cli)
          return (
            <button
              key={cli.id}
              type="button"
              className={`cframe-start-btn${state === 'ready' ? '' : ' pending'}`}
              aria-label={tr('canvas.start.ariaLabel', { name, tip })}
              data-tip={tip}
              disabled={busy}
              onClick={() => start(cli.id)}
            >
              <span className="cframe-start-ring" aria-hidden="true" />
              <CliBrandIcon cliId={cli.id} bundled={cli.bundled} />
              <span className="cframe-start-name">{name}</span>
            </button>
          )
        })}
      </div>
      <div className="cframe-start-links">
        {!project && botFrameId && <FrameBotEntryButton frameId={botFrameId} placement="canvas-empty" disabled={busy} />}
        <button
          type="button"
          className="cframe-start-term"
          data-tip={tr('canvas.start.terminalTip')}
          disabled={busy}
          onClick={openTerminal}
        >
          <TerminalIcon size={12} />
          {terminalLabel ?? tr('canvas.start.openTerminalFirst')}
        </button>
        {clis && moreAgents(clis).length > 0 && <StartMoreAgents clis={clis} disabled={busy} onPick={start} />}
      </div>
      {/* 「限定技能范围」逃生口，同终端那颗一样弱一档、默认收起。
          不是给三颗 AI 按钮拦路：多数人直接点上面就走，这块只服务
          想省上下文/只想给这次对话开一小块工具面的那批人。 */}
      <div className="cframe-start-scope">
        <button
          type="button"
          className="cframe-start-scope-toggle"
          aria-expanded={scopeOpen}
          disabled={busy}
          onClick={() => setScopeOpen((v) => !v)}
        >
          <ChevronDownIcon size={10} className={scopeOpen ? 'is-open' : undefined} />
          {tr('canvas.start.scopeToggle')}
        </button>
        {scopeOpen && (
          <div className="cframe-start-scope-body">
            {packs === null && !packsErr && <div role="status">{tr('canvas.start.checking')}</div>}
            {packsErr && (
              <div className="cframe-start-scope-err" role="alert">
                <span>{tr('scenarioPacks.loadFailed')}</span>
                <button
                  type="button"
                  className="ui-btn ui-btn--sm"
                  onClick={() => { setPacksErr(false); setReloadTick((n) => n + 1) }}
                >
                  {tr('scenarioPacks.retry')}
                </button>
              </div>
            )}
            {packs !== null && (
              <div className="cframe-start-scope-list">
                <button
                  type="button"
                  className={`ui-chip${selectedPackId === undefined ? ' is-selected' : ''}`}
                  aria-pressed={selectedPackId === undefined}
                  onClick={() => setSelectedPackId(undefined)}
                >
                  {tr('canvas.start.scopeNone')}
                </button>
                {packs.map((p) => {
                  const empty = p.skillPaths.length === 0
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`ui-chip${empty ? ' ui-chip--warn' : ''}${selectedPackId === p.id ? ' is-selected' : ''}`}
                      aria-pressed={selectedPackId === p.id}
                      // 空技能包不是 bug（这台机器没装对应技能），但选的那一刻就该让用户看到——
                      // 不是等会话起来才发现 AI 什么都看不到。复用 scenarioPacks.emptySkills 的文案思路，不新造一个。
                      data-tip={empty ? tr('scenarioPacks.emptySkills') : undefined}
                      onClick={() => setSelectedPackId(p.id)}
                    >
                      {packText(p.name)}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>
      {error && <div role="alert">{error}</div>}
    </div>
  )
}
