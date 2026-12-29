import { UsageDashboard } from './UsageDashboard'
// 画布**右侧**抽屉：个人知识库。（原来这里是「基本操作」四个画笔工具，已收成右下角的紧凑图标栏。）
// （2026-08-13 左右对调过：这个抽屉从左挪到了右，资源抽屉从右挪到了左。
//  实际定位见 canvas.css 的 `.wiki-drawer { right: 8px }` 与 `.canvas-drawer { left: 8px }`。）
//
// 放在这儿而不是单开一个页面，理由和角色分区一样：
// 知识库的使用时机是「我正在干活、想起来查一下」，那一刻人在画布上。
// 给它一个专属房间，等于让人为了用它专门跑一趟。
//
// 收件箱那行刻意不只显示数量：数字会涨但不扎人，
// 「最早一份来自 23 天前」才让人意识到只进不出。
import { useCallback, useEffect, useRef, useState } from 'react'
import { isInsideRightPanelRegion } from '../../ui/rightPanelRegion.ts'
import { locale, useT } from '../../i18n.ts'
import type { I18nKey } from '../../../../shared/i18n/index.ts'
import { rich } from './pluginRich'
import { useStore } from '../../store'
import { writeWhenShellReady } from '../../store/writeWhenShellReady'
import type { WikiStatus, Backlink, WikiCommit } from '../../../../shared/types'
import { useWikiSearch } from './useWikiSearch'
import { FileTree } from '../files/FileTree'
import { isWikiSystemEntry } from './wikiTreeHidden'
import { FileLightbox } from './FileLightbox'
import { isImagePath, isVideoPath } from './media'
import { useOpenInCanvas, viewportCenter } from './useOpenInCanvas'
import {
  ChevronRightIcon,
  PlusIcon,
  FolderOpenIcon,
  SparkleIcon,
  TerminalIcon,
  GearIcon
} from '../../ui/Icons'
import { liveMaximizedNode } from '../../store/canvas/selectors'
import { CanvasSkillPanel } from './CanvasSkillPanel'
import { CanvasMarketPanel } from './CanvasMarketPanel'
import { CanvasSchedulePanel } from '../schedule/CanvasSchedulePanel'
import { WikiBaseTabs } from '../wiki/WikiBaseTabs'

/** 更多抽屉三页共用外壳，保留 Skill 与知识库的既有功能和点击边界。 */
type DrawerMode = 'usage' | 'wiki' | 'skill' | 'market' | 'schedule'

const MODES: { id: DrawerMode; label: I18nKey; tip: I18nKey }[] = [
  { id: 'usage', label: 'panels.more.usage', tip: 'panels.more.usageTip' },
  { id: 'skill', label: 'panels.more.skill', tip: 'panels.more.skillTip' },
  { id: 'market', label: 'panels.more.plugins', tip: 'panels.more.pluginsTip' },
  { id: 'wiki', label: 'panels.more.wiki', tip: 'panels.more.wikiTip' },
  { id: 'schedule', label: 'panels.more.schedule', tip: 'panels.more.scheduleTip' }
]

export function CanvasWikiDrawer(): JSX.Element | null {
  const tr = useT()
  const maximizedNode = useStore(liveMaximizedNode)
  // 开合状态在 store 的仲裁点里（rightPanel === 'more'），不再是组件自己的 useState：
  // 右侧还有「助理」面板，两个面板各管各的开合 / 点外面收起，就会重叠、互相误关（2026-10-22，见 store/rightPanel.ts）。
  const open = useStore((s) => s.rightPanel === 'more')
  const openRightPanel = useStore((s) => s.openRightPanel)
  const closeRightPanel = useStore((s) => s.closeRightPanel)
  const setOpen = useCallback(
    (v: boolean): void => (v ? openRightPanel('more', 'user') : closeRightPanel('more')),
    [openRightPanel, closeRightPanel]
  )
  const [hover, setHover] = useState(false)
  const [mode, setMode] = useState<DrawerMode>('usage')

  const [st, setSt] = useState<WikiStatus | null>(null)
  const [busy, setBusy] = useState('')
  const [dropping, setDropping] = useState(false)
  // 点开一篇笔记先进灯箱看（看完即走）。**灯箱里可以改** —— fsGuard 认知识库根，
  // 而且人就在原地看这个文件。拖到画布上那份仍是只读（内容离开知识库目录后
  // 不该被顺手改掉，既有决定不变），两件事别混。
  const [lightbox, setLightbox] = useState<string | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  // 知识库文件 → 画布：自由 + **只读**节点。这条路的实现在 useOpenInCanvas 里，
  // 和 skill 面板共用一份（两边只差「落地的节点可不可写」这一个参数）。
  // 只读这条不能动：内容离开知识库目录后不该在画布上被顺手改掉。
  const { openInCanvas, startFileDrag, htmlChoice, canPlace } = useOpenInCanvas({ readOnly: true })
  const [links, setLinks] = useState<Backlink[]>([])
  const [treeKey, setTreeKey] = useState(0)
  const [setupRevision, setSetupRevision] = useState(0)
  // 标签条当前选中的是默认本地库（或一个库都没有）：下面的单库界面才显示
  const [showLocal, setShowLocal] = useState(false)
  const [q, setQ] = useState('')
  const hits = useWikiSearch(q)
  const [settings, setSettings] = useState(false)
  // 2026-10-08 首屏收敛：系统文件（.DS_Store、*.eas-backup、宿主维护的 AGENTS.md / CLAUDE.md）默认不画，底下开关一点就全显示
  const [showSystem, setShowSystem] = useState(false)
  const [history, setHistory] = useState<WikiCommit[] | null>(null)
  const ttQueue = useStore((s) => s.ttQueue)
  const enqueueTranscribe = useStore((s) => s.enqueueTranscribe)
  const openTerminal = useStore((s) => s.openTerminal)

  const refresh = useCallback(async (): Promise<void> => {
    setSt(await window.api.wiki.status())
  }, [])
  // 多库列表里加 / 断开 / 改了默认本地库：重读状态、文件树重挂
  const onBasesChanged = useCallback((): void => {
    void refresh()
    setTreeKey((k) => k + 1)
  }, [refresh])

  // 抽屉打开时点外面收起（延后一拍挂载，避开「开抽屉那一下」）
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      const t = e.target as HTMLElement
      // 点在任一右侧面板（更多 / 助理）或 portal 弹层里都不算外面：判定提到 ui/rightPanelRegion.ts，
      // 豁免名单（右键菜单、确认框、.ur-dialog、知识库标签条弹窗 .wkb-pop）和「外壳而不是抽屉本体」的道理都在那里。
      // 模式胶囊挂在抽屉左侧、DOM 上是 .wk-shell 的兄弟，外壳 .wk-shell 带 data-rp-region，所以胶囊自然在区域里。
      if (!isInsideRightPanelRegion(t)) setOpen(false)
    }
    const t = window.setTimeout(() => document.addEventListener('mousedown', onDown, true), 0)
    return () => {
      window.clearTimeout(t)
      document.removeEventListener('mousedown', onDown, true)
    }
  }, [open])

  // 打开时刷新一次：外面可能刚往收件箱丢了东西
  useEffect(() => {
    if (open) void refresh()
  }, [open, refresh])

  // 开合状态不用再同步给全局：store 里 wikiDrawerOpen 本来就是 rightPanel 的派生值（左下角缩略图靠它让位）

  const afterSetup = async (): Promise<void> => {
    await refresh()
    setTreeKey((k) => k + 1)
    setSetupRevision((n) => n + 1)
  }

  /** 视频/音频进收件箱后自动排队转录：本机跑、不花 token、不碰 wiki 正文。
   *  等用户想整理的时候，最耗时的那一步已经做完了。
   *  收件箱目录名由主进程给（inboxDir）——这里曾经写死成老库的中文名「00-收件箱」，
   *  于是新库（00-inbox）上放进去的音视频路径全是错的，转录静默不发生。 */
  const queueMedia = async (names: string[], root: string, inboxDir: string): Promise<void> => {
    const media = names
      .filter((n) => isVideoPath(n) || /\.(mp3|m4a|wav|aac|flac|ogg|opus)$/i.test(n))
      .map((n) => ({ name: n, path: `${root}/${inboxDir}/${n}` }))
    if (media.length) enqueueTranscribe(media)
  }

  const addFiles = async (paths: string[]): Promise<void> => {
    if (!paths.length) return
    setBusy(tr('panels.wiki.adding', { n: paths.length }))
    const r = await window.api.wiki.addToInbox(paths)
    // 整个调用被拒绝（没设置知识库位置、或分类配置读不出来）时 done/failed 都是 undefined，
    // 不判 r.ok 的话下面会静默清空 busy 提示，看起来像"点了但什么都没发生"——
    // 之前只有"没设置位置"一种会走到这里，这次分类配置读不出来也会走同一条路。
    if (!r.ok) {
      setBusy(tr('panels.wiki.failed', { error: r.error ?? '' }))
      return
    }
    if (r.status?.path && r.inboxDir) void queueMedia(r.done ?? [], r.status.path, r.inboxDir)
    await refresh()
    setBusy(r.failed?.length ? tr('panels.wiki.addedFailed', { done: r.done?.length ?? 0, failed: r.failed.length }) : '')
    if (!r.failed?.length) setTimeout(() => setBusy(''), 1800)
  }

  // 从访达拖文件进来。Electron 32 起 File.path 被移除，直接读是 undefined 且不报错，
  // 必须走 preload 里包的 webUtils.getPathForFile
  const onDrop = (e: React.DragEvent): void => {
    e.preventDefault()
    setDropping(false)
    const paths = [...e.dataTransfer.files].map((f) => window.api.pathForFile(f)).filter(Boolean)
    void addFiles(paths)
  }

  const pickFiles = async (): Promise<void> => {
    const files = await window.api.wiki.pickFiles()
    void addFiles(files)
  }

  const selectNote = async (p: string): Promise<void> => {
    setSel(p)
    setLinks(await window.api.wiki.backlinks(p))
  }

  if (maximizedNode) return null

  // 抽屉本体**始终挂载**，收起时靠 transform 移出画面——和左侧资源抽屉同一套做法。
  // 以前是 `if (!open) return <边缘触发器>`，整个组件不渲染，所以展开是「啪」地出现，
  // 没有任何过渡可言。要动画就必须有个能从 A 补间到 B 的元素在那儿。
  return (
    <>
      {!open && (
        <div className={`wk-edge${hover ? ' hot' : ''}`}>
          <span
            className="wk-edge-guide"
            data-tip={tr('panels.more.expandTip')}
            onMouseEnter={() => setHover(true)}
            onMouseLeave={() => setHover(false)}
            onClick={() => {
              setHover(false)
              setOpen(true)
            }}
          >
            <span className="wk-edge-label">{tr('panels.more.title')}</span>
          </span>
        </div>
      )}
      <div className={`wk-shell${open ? ' open' : ''}`} data-rp-region>
        {/* 左侧竖排页签归 .wk-shell 所有：切页不能触发 outside-click 收起。 */}

        <div className="wk-seg">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`wk-seg-btn${mode === m.id ? ' on' : ''}`}
              onClick={() => setMode(m.id)}
              data-tip={tr(m.tip)}
            >
              {tr(m.label)}
            </button>
          ))}
        </div>
    <aside
      className={`wiki-drawer${open ? ' open' : ' closed'}${dropping ? ' dropping' : ''}`}
      onDragOver={(e) => {
        // 和 onDrop 同一个条件（showLocal）：选中的不是本地默认库时，抽屉不接收拖入——否则会高亮却不处理，高亮还一直不消（发版审查抓到）
        if (mode !== 'wiki' || !st?.exists || !showLocal) return
        e.preventDefault()
        setDropping(true)
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={mode === 'wiki' && showLocal ? onDrop : undefined}
    >
      {/* 技能库自己画标题栏：右侧要放目录选择 */}
      {mode !== 'skill' && <div className="wk-head">
        <span className="wk-title">{tr('panels.more.title')}</span>
        {mode === 'wiki' && showLocal && !!st?.exists && (
          <>
            <button className="wk-icon ui-btn ui-btn--icon ui-btn--sm" data-tip={tr('panels.wiki.reveal')} onClick={() => void window.api.wiki.reveal()}>
              <FolderOpenIcon size={12} />
            </button>
            <button
              className="wk-icon ui-btn ui-btn--icon ui-btn--sm"
              data-tip={tr('panels.wiki.openTerminalTip')}
              onClick={() => void openTerminal({ projectId: null, cwd: st.path ?? undefined })}
            >
              <TerminalIcon size={12} />
            </button>
            <button
              className={`wk-icon ui-btn ui-btn--icon ui-btn--sm${settings ? ' on' : ''}`}
              data-tip={tr('panels.wiki.locationSettings')}
              onClick={() => setSettings((v) => !v)}
            >
              <GearIcon size={12} />
            </button>
          </>
        )}
      </div>}

      {mode === 'usage' ? (
        <UsageDashboard active={open} />
      ) : mode === 'skill' ? (
        <CanvasSkillPanel />
      ) : mode === 'market' ? (
        <CanvasMarketPanel />
      ) : mode === 'schedule' ? (
        <CanvasSchedulePanel />
      ) : (
        <>
          {/* ── 多库标签条（2026-10-15 取代 10-14 的多库列表）：一排标签 + 末尾「+」，管理全在当前标签的设置弹窗里。
              下面的单库界面一个字不动，仍只对默认本地库；选中别的库时藏起来（那个库的内容在标签条下面的索引概览里） ── */}
          <WikiBaseTabs active={open} setupRevision={setupRevision} onChanged={onBasesChanged} onActiveChange={setShowLocal} />
          {/* ── 未配置：一屏引导 ── */}
          {/* looksEmpty 也走引导页：那种状态下用户需要的是「重新指向 / 换个位置」这两个按钮，
              而不是一棵空树。显示空树等于让他自己去猜文件哪儿去了。 */}
          {showLocal && st && (!st.configured || !st.exists || st.looksEmpty ? (
            <div className="wk-setup">
              <div className="wk-setup-icon">
                <SparkleIcon size={16} />
              </div>
              <b>{tr('panels.wiki.setupTitle')}</b>
              <p>
                {tr('panels.wiki.setupDesc')}
                <br />
                <span className="wk-dim">{tr('panels.wiki.setupDesc2')}</span>
              </p>
              {st?.configured && !st.exists && (
                <div className="wk-warn">{tr('panels.wiki.pathMissing', { path: st.path ?? '' })}</div>
              )}
              {/* 目录在、但骨架一个都读不到。这种情况以前会显示成一个正常的空知识库，
                  人会以为文件被删了 —— 必须把「可能是指错了 / 读不出来」摆到台面上。 */}
              {st?.configured && st.exists && st.looksEmpty && (
                <div className="wk-warn">
                  {rich(tr('panels.wiki.looksEmpty', { path: st.path ?? '' }))}
                </div>
              )}
              {open && <WikiSetupLocation onCreated={afterSetup} />}
              <span className="wk-dim wk-tiny">{tr('panels.wiki.obsidianHint')}</span>
            </div>
          ) : (
            <>
              {/* 分类配置(.eas-wiki.json)在，但读不出来/不是合法 JSON/校验不过——这种情况下
                  main/wiki/schema.ts 的 initWiki 不会往库里建目录、改说明书（回落成内置分类
                  会把这个自定义库真的改写成内置形状，不可逆），只能停在原地等用户把文件改好。
                  这条提示就是把这件事讲清楚，免得用户以为软件卡住了或者数据丢了。 */}
              {st.taxonomyState === 'broken' && (
                <div className="wk-warn wk-taxo-warn">
                  {rich(tr('panels.wiki.taxoBroken'))}
                  {!!st.taxonomyError && (
                    <>
                      <br />
                      <span className="wk-dim wk-tiny">{tr('panels.wiki.taxoReason', { error: st.taxonomyError })}</span>
                    </>
                  )}
                </div>
              )}

              {settings && (
                <div className="wk-settings">
                  <div className="wk-set-k">{tr('panels.wiki.currentLocation')}</div>
                  <div className="wk-path" title={st.path ?? ''}>
                    {st.path}
                  </div>
                  <div className="wk-set-btns">
                    <button className="ui-btn ui-btn--sm"
                      onClick={async () => {
                        const p = await window.api.wiki.pickPath()
                        if (!p) return
                        // 换位置只改指向，不搬文件——搬家的决定该由用户在访达里做
                        await window.api.wiki.setPath(p)
                        await window.api.wiki.init(p)
                        await refresh()
                        setTreeKey((k) => k + 1)
                        setSettings(false)
                      }}
                    >
                      {tr('panels.wiki.changeLocation')}
                    </button>
                    <button className="danger ui-btn ui-btn--sm"
                      onClick={async () => {
                        await window.api.wiki.forget()
                        await refresh()
                        setSettings(false)
                      }}
                    >
                      {tr('panels.wiki.unbind')}
                    </button>
                  </div>
                  <div className="wk-dim wk-tiny">{rich(tr('panels.wiki.unbindNote'))}</div>
                  <div className="wk-set-k" style={{ marginTop: 4 }}>
                    {st.hasGit ? tr('panels.wiki.versioning') : tr('panels.wiki.versioningOff')}
                  </div>
                  {st.hasGit ? (
                    <>
                      <button
                        className="wk-ghost ui-btn"
                        onClick={() => void window.api.wiki.history(20).then(setHistory)}
                      >
                        {tr('panels.wiki.historyRollback')}
                      </button>
                      {history && (
                        <div className="wk-hist">
                          {history.length === 0 && <div className="wk-dim wk-tiny">{tr('panels.wiki.noCommits')}</div>}
                          {history.map((c) => (
                            <button
                              key={c.sha}
                              className="wk-hist-row"
                              onClick={() =>
                                void (async () => {
                                  // 回滚前先把现状另存一个提交——「回滚」本身也该是可撤销的
                                  const r = await window.api.wiki.rollback(c.sha)
                                  if (r.ok) {
                                    await refresh()
                                    setTreeKey((k) => k + 1)
                                    setHistory(await window.api.wiki.history(20))
                                  }
                                })()
                              }
                              data-tip={tr('panels.wiki.rollbackTip')}
                            >
                              <span>{c.subject.replace(/^\[eas\]\s*/, '')}</span>
                              <em>{new Date(c.at).toLocaleString(locale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</em>
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <button
                        className="wk-ghost ui-btn"
                        onClick={() =>
                          void window.api.wiki.gitInit().then(async () => {
                            await refresh()
                          })
                        }
                      >
                        {tr('panels.wiki.gitInit')}
                      </button>
                      <div className="wk-dim wk-tiny">{rich(tr('panels.wiki.gitWhy'))}</div>
                    </>
                  )}
                </div>
              )}

              <input
                className="wk-search ui-input"
                placeholder={tr('panels.wiki.searchPh')}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                spellCheck={false}
              />

              {/* ── 收件箱：给压力不只给数字 ── */}
              <button className={`wk-inbox${st.inbox ? ' has' : ''}`} onClick={() => void pickFiles()}>
                <span className="wk-inbox-k">{tr('panels.wiki.inbox')}</span>
                {st.inbox ? (
                  <span className="wk-inbox-v">
                    <b>{st.inbox}</b>
                    {st.oldestInboxDays !== null && (
                      <em>
                        {st.oldestInboxDays === 0
                          ? tr('panels.wiki.inboxToday')
                          : tr('panels.wiki.inboxOldest', { n: st.oldestInboxDays })}
                      </em>
                    )}
                  </span>
                ) : (
                  <span className="wk-inbox-v empty">{tr('panels.wiki.inboxEmpty')}</span>
                )}
                <PlusIcon size={12} />
              </button>

              {!!st.inbox && (
                <button
                  className="wk-tidy"
                  onClick={() => {
                    // 不代跑：在知识库目录开个终端把指令填进去，回车由用户按。
                    // agent 会走 wiki_inbox → wiki_archive_plan（弹审批面板）→ wiki_archive_exec
                    void openTerminal({ projectId: null, cwd: st.path ?? undefined })
                      .then((leafId) => writeWhenShellReady(useStore.getState, leafId, '整理一下收件箱')) // i18n-allow: 发给 agent 的指令，不翻
                  }}
                >
                  {tr('panels.wiki.tidyN', { n: st.inbox })}
                </button>
              )}

              {/* 转录进度：半小时的视频要跑几分钟，不给进度就像卡住了 */}
              {ttQueue.some((x) => x.state === 'run' || x.state === 'wait') && (
                <div className="wk-tt">
                  {ttQueue
                    .filter((x) => x.state === 'run' || x.state === 'wait')
                    .slice(0, 3)
                    .map((x) => (
                      <div key={x.path} className="wk-tt-row">
                        <span className="wk-tt-name">{x.name}</span>
                        <em>
                          {x.state === 'wait'
                            ? tr('panels.wiki.ttWait')
                            : x.total
                              ? tr('panels.wiki.ttRun', { done: x.done, total: x.total })
                              : tr('panels.wiki.ttDecode')}
                        </em>
                      </div>
                    ))}
                  <div className="wk-dim wk-tiny">{tr('panels.wiki.ttNote')}</div>
                </div>
              )}
              {ttQueue.some((x) => x.state === 'fail') && (
                <div className="wk-tt fail">
                  {ttQueue
                    .filter((x) => x.state === 'fail')
                    .slice(0, 2)
                    .map((x) => (
                      <div key={x.path} className="wk-tt-row">
                        <span className="wk-tt-name">{x.name}</span>
                        <em>{x.error?.slice(0, 40)}</em>
                      </div>
                    ))}
                </div>
              )}

              {/* 知识库通过 MCP 工具 wiki_query 生效，没有「装/过期」这回事——
                  每次调用都当场读盘。这行只是把「专属」这个边界说清楚，不是状态指示灯。 */}
              <div className="wk-rules ok">
                <span>{tr('panels.wiki.scopeNote')}</span>
              </div>

              {/* 搜到东西时用结果替换文件树——同时显示两个会让人不知道该看哪 */}
              {q.trim() ? (
                <div className="wk-hits">
                  {hits?.length === 0 ? (
                    <div className="wk-dim wk-tiny wk-pad">{tr('panels.wiki.noHits', { q })}</div>
                  ) : (
                    hits?.map((h) => (
                      <button
                        key={h.file}
                        className="wk-hit"
                        onClick={() => {
                          const abs = st.path + '/' + h.file
                          void selectNote(abs)
                          setLightbox(abs)
                        }}
                      >
                        <b>{h.title}</b>
                        <span>{h.snippet}</span>
                      </button>
                    ))
                  )}
                </div>
              ) : null}

              {/* ── 文件树 ── */}
              <div
                className="wk-tree"
                style={q.trim() ? { display: 'none' } : undefined}
                onMouseDown={(e) => {
                  // 内联输入框（重命名）上的 mousedown 让给它自己：不跳过的话这里会把它
                  // 当成「拖笔记去画布」的起手，输入框里划选文字会变成拖拽手势
                  if ((e.target as HTMLElement).closest('input')) return
                  const item = (e.target as HTMLElement).closest('.tree-item') as HTMLElement | null
                  const p = item?.dataset.path
                  if (!p || item?.dataset.dir) return
                  startFileDrag(p, e, () => void selectNote(p)) // 没挪动 = 普通点击，选中看反链
                }}
                onDoubleClick={(e) => {
                  // 双击笔记 → 灯箱。落画布是拖拽和灯箱里那个按钮的事，见 FileLightbox 文件头。
                  const item = (e.target as HTMLElement).closest('.tree-item') as HTMLElement | null
                  const p = item?.dataset.path
                  if (!p || item?.dataset.dir) return
                  setLightbox(p)
                }}
              >
                <FileTree key={`${st.path}-${treeKey}-${showSystem ? 'all' : 'tidy'}`} rootPath={st.path!} refreshKey={treeKey} hideEntry={showSystem ? undefined : (en) => isWikiSystemEntry(en, st.path!)} />
              </div>
              {!q.trim() && (
                <button type="button" className="wk-system-toggle" aria-pressed={showSystem} onClick={() => setShowSystem((v) => !v)}>
                  {showSystem ? tr('panels.wiki.hideSystemFiles') : tr('panels.wiki.showSystemFiles')}
                </button>
              )}

              {/* ── 反向链接：日用品，比图谱重要 ── */}
              {!!sel && (
                <div className="wk-back">
                  <div className="wk-back-h">
                    <ChevronRightIcon size={12} />
                    {tr('panels.wiki.backlinks', { name: sel.split('/').pop() ?? '' })}
                  </div>
                  {links.length === 0 ? (
                    <div className="wk-dim wk-tiny">{tr('panels.wiki.noBacklinks')}</div>
                  ) : (
                    links.slice(0, 12).map((b, i) => (
                      <div key={i} className="wk-back-row" data-tip={b.text}>
                        ← {b.file}
                      </div>
                    ))
                  )}
                </div>
              )}

              {!!busy && <div className="wk-busy">{busy}</div>}
            </>
          ))}
        </>
      )}
    </aside>
      </div>
    {htmlChoice}
    {!!lightbox && (
      <FileLightbox
        filePath={lightbox}
        onClose={() => setLightbox(null)}
        // 分屏下没有画布，不出「放到画布」按钮（不传 = 不出，见 FileLightbox）
        onSendToCanvas={
          canPlace
            ? (fp) => {
                const { wx, wy } = viewportCenter()
                openInCanvas(fp, wx - 90, wy - 15)
              }
            : undefined
        }
      />
    )}
    </>
  )
}

/** 仅在可见的默认本地库建库引导中挂载。离开后丢弃旧建议，不把建议位置当作写入指令。 */
function WikiSetupLocation({ onCreated }: { onCreated(): Promise<void> }): JSX.Element {
  const tr = useT()
  const [suggestion, setSuggestion] = useState<string | null>()
  const [action, setAction] = useState<'picking' | 'creating' | null>(null)
  const [error, setError] = useState('')
  const mounted = useRef(false)
  useEffect(() => {
    let current = true
    mounted.current = true
    void window.api.wiki.suggestPath().then(
      (p) => { if (current) setSuggestion(p || null) },
      () => { if (current) setSuggestion(null) }
    )
    return () => { current = false; mounted.current = false }
  }, [])

  const create = async (pick: boolean): Promise<void> => {
    if (action) return
    setError('')
    try {
      setAction(pick ? 'picking' : 'creating')
      const root = pick ? await window.api.wiki.pickPath() : suggestion
      if (!root || !mounted.current) return
      setAction('creating')
      const result = await window.api.wiki.init(root)
      if (result.ok) await onCreated()
      else if (mounted.current) setError(result.error ? tr('panels.wiki.failed', { error: result.error }) : tr('panels.wiki.actionFailed'))
    } catch {
      if (mounted.current) setError(tr('panels.wiki.actionFailed'))
    } finally {
      if (mounted.current) setAction(null)
    }
  }

  return (
    <>
      {suggestion && (
        <>
          <button type="button" className="wk-primary" data-wiki-default disabled={action !== null} onClick={() => void create(false)}>
            {tr('panels.wiki.createSuggested')}
          </button>
          <span className="wk-dim wk-tiny wk-path">{suggestion}</span>
        </>
      )}
      {suggestion === null && <span className="wk-dim" data-wiki-unavailable role="status">{tr('panels.wiki.unavailable')}</span>}
      <button type="button" className={suggestion ? 'wk-ghost ui-btn' : 'wk-primary'} data-wiki-pick disabled={action !== null} onClick={() => void create(true)}>
        {tr(suggestion ? 'panels.wiki.pickElsewhere' : 'panels.wiki.chooseFolder')}
      </button>
      {action && <span className="wk-dim wk-tiny" role="status">{tr(action === 'picking' ? 'panels.wiki.picking' : 'panels.wiki.creating')}</span>}
      {error && <span className="wk-warn" role="alert">{error}</span>}
    </>
  )
}
