import { t, useT } from '../../i18n.ts'

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { DirEntry, PluginInfo, PluginPanelDef, RecentFile } from '../../../../shared/types'
import { userPanels } from '../../../../shared/pluginPanelSurface'
import { useMenuAnchor, useDismiss } from '../../ui/CanvasContextMenu'
import { ChevronLeftIcon, ClockIcon, CodeIcon, DictIcon, FileIcon, FolderIcon, GlobeIcon, GridIcon, ImageIcon, FilesIcon, SparkleIcon, TerminalIcon } from '../../ui/Icons'
import { previewOf } from '../../../../shared/filePreview.ts'
import { sortPickerFiles } from '../../../../shared/pickerKinds'
import { SplitText } from '../../ui/SplitText'
import { PluginLogo } from './pluginLogos'
import { useStore } from '../../store'
import { collectLeaves, type PaneState } from '../../layout'
import { useChatTitles } from '../agentChat/chatTitles.ts'
import { getCanvasComponent } from './components/registry'
import { listFrameModules, type ModuleGroupId, type ModuleRow } from './pickerModules.ts'
import { PopExit } from '../../ui/PopExit'
import { createSwrCache } from '../../swrCache'
import { useProgressiveCount } from '../../progressiveList'

const MAX_RECENT = 60
// 「文档 / 多媒体」要整个根目录递归扫一遍（最多 6 万个条目、3000 行），每次打开都重扫用户得干等（2026-11-24）：
// 按「根目录 + 类型」记下上一次的结果，再打开先顶上、后台刷一份回来再换（同 key 同时只扫一次）。
const kindCache = createSwrCache<RecentFile[]>({ max: 6, ttlMs: 10 * 60_000 })
const recentCache = createSwrCache<RecentFile[]>({ max: 4, ttlMs: 10 * 60_000 })
const sameFiles = (a: RecentFile[] | null | undefined, b: RecentFile[]): boolean =>
  !!a && a.length === b.length && a.every((f, i) => f.path === b[i].path && f.time === b[i].time)

function ModelIcon({ size = 12 }: { size?: number }): JSX.Element {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <path d="m12 2 9 5v10l-9 5-9-5V7Z M3 7l9 5 9-5 M12 12v10" />
  </svg>
}

// 行图标按 previewOf 的看法选（同一份判定，别在这里再列一份扩展名）；代码扩展名那条正则只挑图标、不判能不能看
function FileGlyph({ path }: { path: string }): JSX.Element {
  const v = previewOf(path).viewer
  if (v === 'model') return <ModelIcon size={14} />
  if (v === 'image' || v === 'video') return <ImageIcon size={14} />
  if (v === 'html') return <GlobeIcon size={14} />
  if (v === 'pdf') return <FileIcon size={14} />
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  if (/^(ts|tsx|js|jsx|py|go|rs|java|c|h|cpp|sh|json|css|vue|swift|rb|php)$/.test(ext))
    return <CodeIcon size={14} />
  return <FileIcon size={14} />
}

// 创建时间：今天只给时分，昨天点名，更早给月日——菜单里一列窄字，越短越好扫
function fmtTime(ms: number): string {
  const d = new Date(ms)
  const now = new Date()
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const sameDay = (a: Date, b: Date): boolean =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  if (sameDay(d, now)) return hm
  const y = new Date(now.getTime() - 86400000)
  if (sameDay(d, y)) return t('canvas.picker.yesterday', { time: hm })
  return `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')}`
}

const MODULE_GROUP_LABEL: Record<ModuleGroupId, string> = {
  agent: 'canvas.picker.modGroup.agent',
  terminal: 'canvas.picker.modGroup.terminal',
  doc: 'canvas.picker.modGroup.doc',
  code: 'canvas.picker.modGroup.code',
  media: 'canvas.picker.modGroup.media',
  web: 'canvas.picker.modGroup.web',
  panel: 'canvas.picker.modGroup.panel',
  other: 'canvas.picker.modGroup.other'
}

/** 「模块」视图的行首图标：和各模块自己头部用的保持一致（面板类型下拉 / 组件注册表 / 插件图标），认图标就能认出是哪一类 */
function ModuleGlyph({ row, plugin }: { row: ModuleRow; plugin?: PluginInfo }): JSX.Element {
  if (row.kind === 'agent') return <SparkleIcon size={14} />
  if (row.kind === 'terminal') return <TerminalIcon size={14} />
  if (row.kind === 'web') return <GlobeIcon size={14} />
  if (row.kind === 'code' || row.kind === 'image')
    return row.filePath ? <FileGlyph path={row.filePath} /> : row.kind === 'image' ? <ImageIcon size={14} /> : <CodeIcon size={14} />
  if (row.kind === 'dict') return <DictIcon size={14} />
  if (row.kind === 'wiki') return <FilesIcon size={14} />
  if (row.kind.startsWith('component:')) {
    if (plugin) return <PluginLogo name={plugin.name} brandColor={plugin.brandColor} iconDataUrl={plugin.iconDataUrl} eas={plugin.cli === 'eas'} size={16} radius={4} />
    const Icon = getCanvasComponent(row.kind.slice('component:'.length))?.Icon
    if (Icon) return <Icon size={14} />
  }
  return <GridIcon size={14} />
}

export function CanvasFilePicker({
  x,
  y,
  root,
  rootName,
  frameId,
  onPick,
  onPickPlugin,
  onOpenPanel,
  onClose,
  pluginsOnly = false
}: {
  pluginsOnly?: boolean
  x: number
  y: number
  /** 双击的是哪个 Frame。「模块」视图列它里面的模块；不传就没有「模块」这一档 */
  frameId?: string
  /** 起始目录：子 Frame 用它的 folderPath，项目 Frame 用项目根 */
  root: string
  rootName: string
  onPick: (filePath: string) => void
  /** 选了一个插件：调用方据此在这个 Frame 里开一个绑定该插件的 AI 对话节点 */
  onPickPlugin: (p: PluginInfo) => void
  /** 自家插件（cli==='eas'）有面板时：打开面板（面板独立于会话，设计稿决定 #6） */
  onOpenPanel?: (p: PluginInfo, panel: PluginPanelDef) => void
  onClose: () => void
}): JSX.Element {
  const tr = useT()
  // 默认「模块」；没有 frameId（没有这一档）或这个 Frame 里还没有任何模块时落在「文件夹」（理由见文件头）
  const [mode, setMode] = useState<'tree' | 'recent' | 'nodes' | 'plugin'>(() => {
    if (pluginsOnly) return 'plugin'
    if (!frameId) return 'tree'
    const nodes = useStore.getState().canvas.frames.find((f) => f.id === frameId)?.nodes
    return nodes && nodes.length > 0 ? 'nodes' : 'tree'
  })
  const chooseMode = (next: 'tree' | 'recent' | 'nodes'): void => setMode(next)
  /** 文件两档（文件夹 / 最近）。类型筛选、读盘、「读取中」都只属于它们 */
  const fileMode = mode === 'tree' || mode === 'recent'
  const filterTouched = useRef(false)
  // 已装插件。**仅右键打开插件视图时才拉** —— 扫两个 CLI 的缓存目录是同步 IO，
  // 没人看的时候没必要每次开选择器都跑一遍。
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null)
  const [dir, setDir] = useState(root)
  const [entries, setEntries] = useState<DirEntry[]>([])
  const [recent, setRecent] = useState<RecentFile[] | null>(null)
  const [loading, setLoading] = useState(true)
  // 类型筛选三选一。**文档 / 多媒体都走主进程 fs:findByKind**：整个根目录递归找全，
  // 不再是「最近 60 个里挑」（那样筛完常常只剩几条甚至空）；排序在渲染层按「文件夹 / 最近」摆。
  // 「多媒体」不持久化 —— 它是「这一次我要找图」的临时意图；「文档」沿用 recentDocsOnly 偏好。
  const [filter, setFilter] = useState<'all' | 'docs' | 'media'>('all')
  const [kindFiles, setKindFiles] = useState<RecentFile[] | null>(null)
  useEffect(() => {
    void window.api.prefs.get().then((p) => {
      if (!filterTouched.current && p.recentDocsOnly) setFilter('docs')
    }).catch(() => {})
  }, [])
  const ref = useRef<HTMLDivElement>(null)
  const headVisible = mode !== 'nodes'
  // 标题行一出一进会把下面的胶囊顶下去 / 拉上来 —— 点着「文件夹」切过去，胶囊就从鼠标底下跑了，
  // 想点回「模块」得追着它。所以切换时把整个浮层的顶边补偿一个标题行的高度，**胶囊和列表留在原处**，
  // 标题行从上面长出来 / 缩回去。基准是「打开那一刻有没有标题行」：打开时的位置仍是双击点，和原来一致。
  const headAtMount = useRef(headVisible).current
  const [headH, setHeadH] = useState(0)
  useLayoutEffect(() => {
    const v = parseFloat(getComputedStyle(ref.current!).getPropertyValue('--cpk-head-h'))
    if (v > 0) setHeadH(v)
  }, [])
  // 尺寸固定（宽 + 定高列表），所以只在挂载时定位一次，切排序/进目录都不会让菜单乱跳
  const pos = useMenuAnchor(x, y - (headVisible ? headH : 0) + (headAtMount ? headH : 0), ref)
  useDismiss(onClose)

  useEffect(() => {
    if (mode !== 'tree' || filter !== 'all') return
    let alive = true
    setLoading(true)
    window.api.fs
      .readDir(dir)
      .then((list) => alive && setEntries(list))
      .catch(() => alive && setEntries([]))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [dir, mode, filter])

  useEffect(() => {
    if (mode !== 'recent' || filter !== 'all') return
    let alive = true
    // 「最近」要整盘扫一遍才能按创建时间排（2 万文件约 0.5 秒，实测再打开也一样慢）：先顶上一次的结果，后台刷一份回来再换（没变化不换）
    const cached = recentCache.peek(root)?.value ?? null
    setRecent(cached)
    setLoading(!cached)
    recentCache
      .fetch(root, () => window.api.fs.recentFiles(root, MAX_RECENT, false))
      .then((list) => alive && setRecent((prev) => (sameFiles(prev, list) ? prev : list)))
      .catch(() => alive && !cached && setRecent([]))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [mode, root, filter])

  useEffect(() => {
    if (!fileMode || filter === 'all') return
    let alive = true
    const key = root + '\u0000' + filter
    const cached = kindCache.peek(key)?.value ?? null
    setKindFiles(cached)
    setLoading(!cached)
    kindCache
      .fetch(key, () => window.api.fs.findByKind(root, filter))
      .then((list) => alive && setKindFiles((prev) => (sameFiles(prev, list) ? prev : list)))
      .catch(() => alive && !cached && setKindFiles([]))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [fileMode, root, filter])
  // 排序只看「文件夹 / 最近」，切换时不用重扫
  const kindSorted = useMemo(() => (kindFiles ? sortPickerFiles(kindFiles, mode === 'recent' ? 'recent' : 'tree') : []), [kindFiles, mode])
  // 最多 3000 行：先画第一屏，其余按帧补齐（切视图 / 切类型回到首屏）
  const kindShown = useProgressiveCount(kindSorted.length, mode + '|' + filter)
  // 文件夹视图：一个目录可能有几千个文件，readDir 一次返回、原来 5000 行同一帧画完（实测一次 80ms+ 的长任务）；换目录回到首屏
  const entriesShown = useProgressiveCount(entries.length, dir + '|' + mode)

  // ── 「模块」视图：这个 Frame 里已有的模块，按类型归组 ──
  const frameNodes = useStore((s) => (frameId ? s.canvas.frames.find((f) => f.id === frameId)?.nodes : undefined))
  const tabs = useStore((s) => s.tabs)
  const chatTitles = useChatTitles()
  // 插件面板行要显示插件自己的名字和图标：只有真有这种行时才去拉插件列表（理由同下面的插件视图）
  const hasPanelNode = !!frameNodes?.some((n) => n.component?.type === 'plugin-panel')
  const [panelPlugins, setPanelPlugins] = useState<PluginInfo[]>([])
  useEffect(() => {
    if (mode !== 'nodes' || !hasPanelNode) return
    let alive = true
    window.api.plugins.list().then((list) => alive && setPanelPlugins(list)).catch(() => {})
    return () => {
      alive = false
    }
  }, [mode, hasPanelNode])
  const moduleGroups = useMemo(() => {
    if (mode !== 'nodes' || !frameNodes) return []
    const panes = new Map<string, PaneState>()
    for (const tab of tabs) for (const leaf of collectLeaves(tab.root)) panes.set(leaf.id, leaf.pane)
    return listFrameModules(frameNodes, {
      paneOfLeaf: (id) => panes.get(id),
      chatTitle: (id) => chatTitles.get(id),
      componentName: (type) => getCanvasComponent(type)?.name,
      pluginName: (id) => panelPlugins.find((p) => p.id === id)?.displayName,
      // 类型的叫法沿用面板类型下拉那一套词条（settings.pane.kind.*），不另起一套
      kindLabel: (kind) => tr(('settings.pane.kind.' + kind) as Parameters<typeof tr>[0]),
      untitledFile: tr('canvas.file.untitled')
    })
  }, [mode, frameNodes, tabs, chatTitles, panelPlugins, tr])
  /** 定位：选中 + 镜头滑过去（focusCanvasNode，MCP 的 canvas_focus_node 背后也是它），不改缩放 */
  const locate = (nodeId: string): void => {
    if (!frameId) return
    const s = useStore.getState()
    s.setCanvasSel(['n:' + frameId + ':' + nodeId])
    s.focusCanvasNode(frameId, nodeId)
    onClose()
  }

  useEffect(() => {
    if (mode !== 'plugin') return
    let alive = true
    setPlugins(null)
    window.api.plugins
      .list()
      .then((list) => alive && setPlugins(list))
      // 扫不到就是一个都没装 —— 空态那句话会给出路，不当错误处理
      .catch(() => alive && setPlugins([]))
    return () => {
      alive = false
    }
  }, [mode])

  // 路径分隔符跟随平台（Windows 是 \），否则「返回上级」在 Windows 上会切出个空串
  const sep = root.includes('\\') ? '\\' : '/'
  const rel = dir === root ? '' : dir.slice(root.length + 1)
  const upDir = dir.slice(0, dir.lastIndexOf(sep))

  const pick = (p: string): void => {
    onPick(p)
    onClose()
  }

  return createPortal(
    <PopExit><div
      ref={ref}
      className="canvas-picker"
      style={{ left: pos?.x ?? x, top: pos?.y ?? y, visibility: pos ? 'visible' : 'hidden' }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {headVisible && (
        <div className="cpk-head">
          <span className="cpk-title">{pluginsOnly ? tr('canvas.menu.plugins') : tr('canvas.picker.insert')}</span>
          <span className="cpk-scope">{rootName}</span>
        </div>
      )}
      {/* ── 两组展开式胶囊 ────────────────────────────────────────
          **选中的摊开成胶囊（图标＋文字），没选中的缩成正圆（只剩图标）。**
          形态对齐知识库抽屉的书签胶囊，那边竖排、这边横排。

          之前这里「怎么看都挤」，根因不在这个设计，而在 canvas.css 里还留着
          上一代的 `.cpk-tabs button` / `.cpk-filters button` —— 权重压过
          `.cpk-pill`，把 padding 吃成 0、又 `flex: 1` 平分宽度，圆的不圆、
          胶囊挤成一团。那两块已删，样式统一由 `.cpk-pill` 一处管。

          hover 刻意**不**展开：六个按钮挨着，鼠标扫过去会一路把邻居顶来顶去。 */}
      {!pluginsOnly && <div className="cpk-bar">
      <div className="cpk-tabs cpk-pills">
        {/* 「模块」放第一个：它是打开时的默认档（空 Frame 除外），默认档摆最前，眼睛不用找 */}
        {frameId && (
          <button
            className={`cpk-pill${mode === 'nodes' ? ' on' : ''}`}
            aria-label={tr('canvas.picker.modules')}
            data-tip={tr('canvas.picker.modulesTip')}
            data-picker-mode="nodes"
            onClick={() => chooseMode('nodes')}
          >
            <GridIcon size={12} />
            <SplitText text={tr('canvas.picker.modules')} />
          </button>
        )}
        <button
          className={`cpk-pill${mode === 'tree' ? ' on' : ''}`}
          aria-label={tr('canvas.picker.folder')}
          data-picker-mode="tree"
          onClick={() => chooseMode('tree')}
        >
          <FolderIcon size={12} />
          <SplitText text={tr('canvas.picker.folder')} />
        </button>
        <button
          className={`cpk-pill${mode === 'recent' ? ' on' : ''}`}
          aria-label={tr('canvas.picker.recent')}
          data-picker-mode="recent"
          onClick={() => chooseMode('recent')}
        >
          <ClockIcon size={12} />
          <SplitText text={tr('canvas.picker.recent')} />
        </button>
      </div>

      {/* 过滤四选一。原来这里是「只保留文档」一个复选框、而且只在「最近」模式出现——
          插图片进画布是这个选择器最常见的用途之一，却只能靠肉眼在一堆代码文件里找。
          **独立插件视图不出现这条** —— 「文档/多媒体」对插件没有意义，留着只是噪声。
          「模块」视图同理：它列的是画布上的模块，不是文件。 */}
      {fileMode && (
      <div className="cpk-filters cpk-pills">
        {(
          [
            { id: 'all', label: tr('canvas.picker.all'), Icon: FilesIcon },
            { id: 'docs', label: tr('canvas.picker.docs'), Icon: FileIcon },
            { id: 'media', label: tr('canvas.picker.media'), Icon: ImageIcon }
          ] as const
        ).map((f) => (
          <button
            key={f.id}
            aria-label={f.label}
            className={`cpk-pill${filter === f.id ? ' on' : ''}`}
            data-tip={
              f.id === 'docs'
                ? tr('canvas.picker.docsTip')
                : f.id === 'media'
                  ? tr('canvas.picker.mediaTip')
                  : undefined
            }
            onClick={() => {
              filterTouched.current = true
              setFilter(f.id)
              // 「文档」那档由主进程筛（见 filter 的说明），要同步过去
              void window.api.prefs.set('recentDocsOnly', f.id === 'docs')
            }}
          >
            <f.Icon size={12} />
            <SplitText text={f.label} />
          </button>
        ))}
      </div>
      )}
      </div>}

      {mode === 'tree' && filter === 'all' && (
        <div className="cpk-path" title={dir}>
          {rel ? rootName + sep + rel : rootName}
        </div>
      )}

      <div className="cpk-list">
        {fileMode && loading && <div className="cpk-empty">{tr('canvas.picker.loading')}</div>}

        {mode === 'nodes' && (
          <>
            {moduleGroups.map((g) => (
              // 组名不再画成小标题（用户：模块部分不要标题）：每一行自带类型图标，类型一眼能认；
              // 同类仍然挨在一起，组与组之间只留一道细分隔（.cpk-group + .cpk-group）。
              // 组名留在 aria-label 里，读屏照样能报「AI 对话 / 终端 …」
              <div key={g.group} className="cpk-group" role="group" aria-label={tr(MODULE_GROUP_LABEL[g.group] as Parameters<typeof tr>[0])} data-module-group={g.group}>
                {g.rows.map((r) => (
                  <button key={r.nodeId} className="cpk-row" data-module-node={r.nodeId} title={r.filePath ?? r.title} onClick={() => locate(r.nodeId)}>
                    <ModuleGlyph row={r} plugin={r.pluginId ? panelPlugins.find((p) => p.id === r.pluginId) : undefined} />
                    <span className="cpk-name">
                      {r.title}
                      {r.hint && <em className="cpk-rel">{r.hint}</em>}
                    </span>
                  </button>
                ))}
              </div>
            ))}
            {!moduleGroups.length && <div className="cpk-empty">{tr('canvas.picker.noModules')}</div>}
          </>
        )}

        {!loading && mode === 'tree' && filter === 'all' && (
          <>
            {dir !== root && (
              <button className="cpk-row up" onClick={() => setDir(upDir)}>
                <ChevronLeftIcon size={14} />
                <span className="cpk-name">{tr('canvas.picker.up')}</span>
              </button>
            )}
            {entries
              .slice(0, entriesShown)
              .map((e) =>
              e.isDir ? (
                <button
                  key={e.path}
                  className={`cpk-row dir${e.isHidden ? ' faint' : ''}`}
                  onClick={() => setDir(e.path)}
                >
                  <FolderIcon size={14} />
                  <span className="cpk-name">{e.name}</span>
                  <span className="cpk-arrow">›</span>
                </button>
              ) : (
                <button
                  key={e.path}
                  className={`cpk-row${e.isHidden ? ' faint' : ''}`}
                  onClick={() => pick(e.path)}
                >
                  <FileGlyph path={e.path} />
                  <span className="cpk-name">{e.name}</span>
                </button>
              )
            )}
            {!entries.length && dir === root && <div className="cpk-empty">{tr('canvas.picker.emptyFolder')}</div>}
          </>
        )}

        {!loading && mode === 'recent' && filter === 'all' && (
          <>
            {(recent ?? [])
              .map((f) => (
              <button key={f.path} className="cpk-row" onClick={() => pick(f.path)} title={f.rel}>
                <FileGlyph path={f.path} />
                <span className="cpk-name">
                  {f.name}
                  {f.rel !== f.name && <em className="cpk-rel">{f.rel.slice(0, -f.name.length)}</em>}
                </span>
                <span className="cpk-time">{fmtTime(f.time)}</span>
              </button>
            ))}
            {recent && !recent.length && <div className="cpk-empty">{tr('canvas.picker.noFiles')}</div>}
          </>
        )}

        {!loading && fileMode && filter !== 'all' && (
          <>
            {kindSorted.slice(0, kindShown).map((f) => (
              <button key={f.path} className="cpk-row" onClick={() => pick(f.path)} title={f.rel}>
                <FileGlyph path={f.path} />
                <span className="cpk-name">
                  {f.name}
                  {f.rel !== f.name && <em className="cpk-rel">{f.rel.slice(0, -f.name.length)}</em>}
                </span>
                {mode === 'recent' && <span className="cpk-time">{fmtTime(f.time)}</span>}
              </button>
            ))}
            {kindFiles && !kindFiles.length && (
              <div className="cpk-empty">{filter === 'docs' ? tr('canvas.picker.noDocs') : tr('canvas.picker.noMedia')}</div>
            )}
          </>
        )}

        {mode === 'plugin' && (
          <>
            {plugins === null && <div className="cpk-empty">{tr('canvas.picker.loading')}</div>}
            {/* 总闸：这里只列**开启的**插件。安装 / 开关都在「更多 › 插件」里做（设计 2026-09-15）。 */}
            {plugins?.filter((p) => p.enabled !== false).map((p) => {
              const panel = p.cli === 'eas' && onOpenPanel ? userPanels(p.panels)[0] : undefined
              return (
              <button
                key={p.id}
                className="cpk-row"
                onClick={() => {
                  // 有面板的自家插件：主动作是打开面板；「对话」在右边的小按钮里
                  if (panel) onOpenPanel!(p, panel)
                  else onPickPlugin(p)
                  onClose()
                }}
              >
                <PluginLogo name={p.name} brandColor={p.brandColor} iconDataUrl={p.iconDataUrl} eas={p.cli === 'eas'} size={16} radius={4} />
                <span className="cpk-name">{p.displayName}</span>
                {panel ? (
                  <span
                    role="button"
                    className="cpk-plug-chat"
                    data-tip={tr('canvas.picker.pluginChatTip')}
                    onClick={(e) => {
                      e.stopPropagation()
                      onPickPlugin(p)
                      onClose()
                    }}
                  >
                    {tr('canvas.picker.chat')}
                  </span>
                ) : (
                  <span className="cpk-time">{p.category ?? (p.cli === 'eas' ? tr('canvas.picker.builtin') : p.cli)}</span>
                )}
              </button>
              )
            })}
            {plugins !== null && !plugins.some((p) => p.enabled !== false) && (
              <div className="cpk-empty">
                {tr('canvas.picker.noPlugins')}
              </div>
            )}
          </>
        )}
      </div>
    </div></PopExit>,
    document.body
  )
}
