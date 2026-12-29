import { useT } from '../../i18n.ts'
import { createArtifactRefreshGate } from './artifactRefresh'
// 画布独有的文件预览节点（不进分屏）：渲染在装饰层 world 内，随视口矢量缩放。
// 内容：代码 → CodeView、网页 → WebView、只读预览（图片 / 视频 / 音频 / 3D / PDF）→ FilePreview；头部可拖动、右下可 resize、× 删除。

import { useState, useRef, useEffect, useCallback } from 'react'
import { useStore } from '../../store'
import { useHidingHolder, useMaximizeFlip } from '../workspace/useFlip.ts'
import { useBornMotion } from './bornMotion'
import type { CanvasNode } from '../../store'
import { CodeView } from '../editor/CodeView'
import { WebView } from '../web/WebView'
import { handleModuleMouseDown } from './dblClickMaximize'
import { armBlankDeselect } from './blankClickDeselectRun'
import { PluginPanel } from '../plugins/PluginPanel'
import { FilePreview } from '../preview/FilePreview'
import { viewerBudgetKey } from '../preview/budgetKey'
import { CodeIcon, ImageIcon, GlobeIcon, CopyIcon, PlayIcon, MusicIcon, CubeIcon, FileIcon, MaximizeIcon, RestoreIcon, FolderIcon, PinIcon } from '../../ui/Icons'
import { useIdleVideoPause } from './useIdleVideoPause'
import { previewOf, isHeavyPreview } from '../../../../shared/filePreview.ts'
import { baseName } from '../../../../shared/baseName.ts'
import { makeSubframeDrop } from './subframeDrop'
import { liveMaximizedNode } from '../../store/canvas/selectors'
import { dropModuleOnTerminal } from './dropOnTerminal'
import { useCanvasDrag, useResizeDrag } from './useResizeDrag.ts'
import { startGroupDrag } from './groupDragRun.ts'
import { InlineNameInput } from '../../ui/InlineNameInput.tsx'
import { IDLE_VP } from './viewportDom'
import { TINY_PX, useContentLod, useFocusWithin } from './contentLod'
import { LodCover } from './LodCover'

export function CanvasFileNode({
  frameId,
  node,
  selected,
  onSelect
}: {
  frameId: string
  node: CanvasNode
  selected?: boolean
  onSelect?: (additive: boolean, ev?: React.MouseEvent) => void
}): JSX.Element | null {
  const tr = useT()
  const [revision, setRevision] = useState(0)
  const refreshGate = useRef<ReturnType<typeof createArtifactRefreshGate> | null>(null)
  if (!refreshGate.current) refreshGate.current = createArtifactRefreshGate(() => setRevision(v => v + 1))
  const onDirtyChange = useCallback((dirty: boolean) => refreshGate.current!.setDirty(dirty), [])
  const onEditingChange = useCallback((editing: boolean) => refreshGate.current!.setEditing(editing), [])
  useEffect(() => {
    const refresh = (event: Event): void => {
      if ((event as CustomEvent).detail?.nodeId !== node.id) return
      // 编辑期间（包括尚未输入/刚保存）不销毁编辑器；退出且无草稿后刷新。
      refreshGate.current!.request()
    }
    window.addEventListener('eas-artifact-refresh', refresh)
    return () => window.removeEventListener('eas-artifact-refresh', refresh)
  }, [node.id])
  const moveNode = useStore((s) => s.moveNode)
  const settleNode = useStore((s) => s.settleNode)
  const resizeNode = useStore((s) => s.resizeNode)
  const settleResize = useStore((s) => s.settleResize)
  const removeNode = useStore((s) => s.removeNode)
  const togglePinNode = useStore((s) => s.togglePinNode)
  const maximizedNode = useStore(liveMaximizedNode)
  const setMaximizedNode = useStore((s) => s.setMaximizedNode)
  /** 最大化后的显示比例（双指捏合调）。**只有最大化的那个用得上** */
  const maxScale = useStore((s) => s.maxScale)
  const setMaxScale = useStore((s) => s.setMaxScale)
  const frames = useStore((s) => s.canvas.frames)
  const isMax = maximizedNode?.frameId === frameId && maximizedNode?.nodeId === node.id
  // 镜头只在自己最大化时要（算铺满屏幕的矩形）；其余时候选择器返回固定常量 —— 订阅整个镜头 = 平移每帧每个节点重渲染（P3）
  const vp = useStore((s) => (isMax ? s.canvas.viewport : IDLE_VP))
  const hold = useHidingHolder(maximizedNode ?? null)
  const hiddenByMax = !!hold && !(hold.frameId === frameId && hold.nodeId === node.id)
  // 视频只在「被选中且没被别人最大化盖住」时才继续播，见 useIdleVideoPause
  const videoRef = useIdleVideoPause(!!selected && !hiddenByMax)
  const maxStyle = ((): React.CSSProperties | null => {
    if (!isMax) return null
    const frame = frames.find((f) => f.id === frameId)
    if (!frame) return null
    const el = document.querySelector('.canvas-viewport') as HTMLElement | null
    const cw = el?.clientWidth ?? window.innerWidth
    const ch = el?.clientHeight ?? window.innerHeight
    return {
      left: -vp.x / vp.scale - frame.x,
      top: -vp.y / vp.scale - frame.y,
      width: cw / vp.scale,
      height: ch / vp.scale,
      zIndex: 200,
      // 最大化后的显示比例（双指捏合调）。挂成 CSS 变量给 `.cfile-body` 用 ——
      // **HTML 节点不吃这个**，它走 webview 自己的 setZoomFactor（见 canvas.css 那条）
      ['--max-scale' as string]: maxScale,
      // 抵消画布缩放：节点在带 scale(vp.scale) 的世界里铺满屏幕，内容要反向缩回 1:1，
      // 标题栏、右上角按钮、网页排版才不会跟着画布比例变大变小（见 canvas.css `.cfile-node.is-max > *`）
      ['--max-counter' as string]: 1 / vp.scale
    } as React.CSSProperties
  })()

  const beginResize = useResizeDrag()
  // 拖动节点同样要让 iframe 让出指针（2026-09-29：插件 iframe 始终接收指针后，划过面板会丢 mouseup）
  const beginDrag = useCanvasDrag()
  const rootRef = useRef<HTMLDivElement>(null)
  useMaximizeFlip(
    rootRef,
    hiddenByMax
      ? null
      : maxStyle
        ? { left: maxStyle.left as number, top: maxStyle.top as number, w: maxStyle.width as number, h: maxStyle.height as number }
        : { left: node.x, top: node.y, w: node.w, h: node.h },
    isMax
  )
  // 新建后第一次可见时播一次出生动画（只认新建 action 的登记，恢复 / 折叠展开 / 切空间不播）
  useBornMotion(rootRef, node.id, !hiddenByMax, 'node')
  const renameNode = useStore((s) => s.renameNode)
  const projectPath = useStore((s) => {
    const fr = s.canvas.frames.find((f) => f.id === frameId)
    return s.projects.find((p) => p.id === fr?.projectId)?.path ?? ''
  })
  // 只订阅「闪的是不是我」：订阅 flashNodeId 本身会让每次闪烁都重渲染全部文件节点
  const flashing = useStore((s) => s.flashNodeId === node.id)
  const frameProjectId = frames.find((f) => f.id === frameId)?.projectId ?? ''
  const [companionOff, setCompanionOff] = useState(false)
  const companionKey = node.pane?.kind === 'web' ? `${node.pane.companion?.key ?? ''}|${node.pane.companion?.openedAt ?? ''}` : ''
  useEffect(() => setCompanionOff(false), [companionKey])
  const [editing, setEditing] = useState(false)
  // 旧代码节点渲染时升级（spec 4.2「旧节点」）：以前放上画板的 PDF / gltf / fbx / obj / stl 存的是 code pane，
  // 按路径判成重查看器格式的就交给 FilePreview 显示，**不改存盘**；它也就不再是代码预览、不进下面的代码 LOD。
  // 按 node.pane 算、放在 hooks 之前（下面 `if (!pane) return null` 之前不能有条件 hook）。
  // .html 选过「看源码」存成的 code 不受影响：html 不是重查看器格式。
  const heavy = !!node.pane && 'filePath' in node.pane && !!node.pane.filePath && isHeavyPreview(previewOf(node.pane.filePath))
  // 低倍缩放内容 LOD（contentLod.ts，画布流畅度 P2）：只降级代码 / Markdown 预览（最重的 DOM）；网页 guest 不能藏、
  // 图片本来就是一张图、插件 iframe 先不动。选中 / 最大化 / 被最大化藏起 / 含焦点（正在编辑）不降级。
  // 太小判据用落定缩放，选择器只回布尔：平移不重渲染
  const lodBodyRef = useRef<HTMLDivElement>(null)
  const lodFocus = useFocusWithin(rootRef)
  const lodTiny = useStore((s) => Math.min(node.w, node.h) * s.canvasCommittedScale < TINY_PX)
  const lod = useContentLod(
    node.pane?.kind === 'code' && !heavy ? 'file:' + frameId + ':' + node.id : null,
    lodBodyRef,
    !!selected || isMax || hiddenByMax || lodFocus || editing,
    lodTiny ? 0 : Infinity
  )
  const pane = node.pane
  if (!pane) return null

  // web 节点头部：页面标题优先，其次主机名/文件名，最后「网页」（手动 node.name 更优先，见下方 ?? ）
  const webLabel = (): string => {
    if (pane.kind !== 'web') return tr('canvas.file.web')
    if (pane.title) return pane.title
    if (!pane.url) return tr('canvas.file.web')
    try {
      const u = new URL(pane.url)
      return u.protocol === 'file:' ? (u.pathname.split('/').pop() || pane.url) : u.hostname
    } catch {
      return pane.url
    }
  }
  const fileName =
    pane.kind === 'web'
      ? webLabel()
      : pane.kind === 'code' || pane.kind === 'image'
        ? (pane.filePath ? baseName(pane.filePath) : tr('canvas.file.untitled'))
        : tr('canvas.file.preview')
  const absPath =
    pane.kind === 'web'
      ? (pane.url ?? '')
      : pane.kind === 'code' || pane.kind === 'image'
        ? (pane.filePath ?? '')
        : ''
  const relPath =
    projectPath && absPath.startsWith(projectPath + '/') ? absPath.slice(projectPath.length + 1) : absPath
  // 只读预览（image pane，或升级显示的旧 PDF / 3D 代码节点）交给 FilePreview；里面放哪种查看器、标题图标是哪个，
  // 都只问 previewOf（灯箱、预览框共用同一份）。别改回在这里各判各的扩展名：加一种格式只改了一处的表现是「双击弹出来一片二进制」
  const viewPath = pane.kind === 'image' || (pane.kind === 'code' && heavy) ? pane.filePath : null
  const viewer = viewPath ? previewOf(viewPath).viewer : null
  const Icon = viewer === 'video'
    ? PlayIcon
    : viewer === 'audio'
      ? MusicIcon
      : viewer === 'model'
        ? CubeIcon
        : viewer === 'pdf'
          ? FileIcon
          : pane.kind === 'image'
            ? ImageIcon
            : pane.kind === 'web'
              ? GlobeIcon
              : CodeIcon

  const startDrag = (e: React.MouseEvent): void => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return
    e.stopPropagation()
    e.preventDefault()
    // 选中由根节点的 onMouseDownCapture 统一处理
    // 多选里的一个：整组一起拖（groupDragRun.ts）
    if (startGroupDrag('n:' + frameId + ':' + node.id, e, beginDrag)) return
    const scale = useStore.getState().canvas.viewport.scale
    const sx = e.clientX
    const sy = e.clientY
    const x0 = node.x
    const y0 = node.y
    const drop = makeSubframeDrop(frameId, node.id)
    const onMove = (ev: MouseEvent): void => {
      drop.track(ev.clientX, ev.clientY) // 悬停子 Frame 1s → 移入
      if (drop.done) return
      moveNode(frameId, node.id, x0 + (ev.clientX - sx) / scale, y0 + (ev.clientY - sy) / scale)
    }
    const onUp = (ev?: MouseEvent): void => {
      drop.end()
      if (!drop.done) settleNode(frameId, node.id) // 未移入子 Frame → 松手若与他人重叠则挪开
      // 落到终端 → 插它所属项目的根路径（projectPath 已经在组件顶部按 frameId 解出来了，
      // 没有项目时是 ''，dropModuleOnTerminal 视同没解出来，什么都不插）
      // 只有真松手才有落点；失焦 / Escape / 丢了 mouseup 收尾时不插
      if (ev) dropModuleOnTerminal(ev, projectPath)
    }
    beginDrag(onMove, onUp)
  }

  const startResize = (e: React.MouseEvent): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const scale = useStore.getState().canvas.viewport.scale
    const sx = e.clientX
    const sy = e.clientY
    const w0 = node.w
    const h0 = node.h
    const onMove = (ev: MouseEvent): void =>
      resizeNode(frameId, node.id, w0 + (ev.clientX - sx) / scale, h0 + (ev.clientY - sy) / scale)
    beginResize(onMove, () => {
      // 松手才让位。拖动过程中就推的话，邻居会跟着鼠标一路乱跳
      settleResize(frameId, node.id)
    })
  }

  return (
    <div
      ref={rootRef}
      className={`cfile-node${selected ? ' sel' : ''}${isMax ? ' is-max' : ''}${flashing ? ' flash' : ''}`}
      data-node-id={node.id}
      data-frame-id={frameId}
      /* 类型角标的色相按这个选（canvas.css 的 --smoke-h）。
         只用来选颜色，不参与任何逻辑 —— 别拿它当类型判据，那个在 store 里。 */
      data-kind={pane.kind}
      // 点模块任意部分即选中（捕获阶段，早于内容；不 preventDefault 故内容交互照常）
      onMouseDownCapture={(e) => {
        // 未选中时双击 → 最大化（口径见 dblClickMaximize.ts）；否则照旧点选
        if (handleModuleMouseDown(e, 'n:' + frameId + ':' + node.id, !!selected, isMax, () => setMaximizedNode({ frameId, nodeId: node.id }))) return
        armBlankDeselect(e, 'n:' + frameId + ':' + node.id, isMax) // 选中之前先记「按下前是否已选中」
        if (!(e.target as HTMLElement).closest('button, input')) onSelect?.(e.shiftKey, e)
      }}
      // 冒泡阶段拦下，避免事件冒泡到 canvas-viewport 触发框选（其 onUp 会 clearCanvasSel 把选中清掉）
      onMouseDown={(e) => e.stopPropagation()}
      style={
        maxStyle ??
        // 有别的节点最大化时把自己藏起来。不能只靠最大化节点的 z-index：
        // 浏览器节点是 <webview>（跨进程合成），永远浮在普通 DOM 之上，压不住。
        // 保留几何，只隐藏绘制；display:none 会把 guest/编辑器尺寸压为 0，恢复时触发重排风暴。
        (hiddenByMax
          ? { left: node.x, top: node.y, width: node.w, height: node.h, visibility: 'hidden', pointerEvents: 'none' }
          : { left: node.x, top: node.y, width: node.w, height: node.h, ...(hold ? { visibility: 'visible', pointerEvents: 'auto' } as const : {}) })
      }
    >
      <div className="cfile-head" onMouseDown={startDrag} onDoubleClick={() => setEditing(true)}>
        <span className="cfile-badge">
          <Icon size={14} />
        </span>
        {editing ? (
          <InlineNameInput
            className="cfile-rename"
            initial={node.name ?? fileName}
            onMouseDown={(e) => e.stopPropagation()}
            onCommit={(v) => {
              renameNode(frameId, node.id, v || fileName) // 空 = 文件名
              setEditing(false)
            }}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <span className="cfile-title" data-tip={absPath || fileName}>
            {node.name ?? fileName}
          </span>
        )}
        {absPath && !isMax && (
          <>
            <button
              className="cfile-btn ui-btn ui-btn--icon ui-btn--sm"
              data-tip={tr('canvas.file.copyAbs')}
              onClick={() => void window.api.clipboard.writeText(absPath)}
            >
              <CopyIcon size={12} />
            </button>
            <button
              className="cfile-btn cfile-btn-rel ui-btn ui-btn--icon ui-btn--sm"
              data-tip={tr('canvas.file.copyRel')}
              onClick={() => void window.api.clipboard.writeText(relPath)}
            >
              <CopyIcon size={12} />
            </button>
            <button
              className="cfile-btn ui-btn ui-btn--icon ui-btn--sm"
              data-tip={tr('canvas.file.reveal')}
              onClick={() => void window.api.fs.showInFolder(absPath)}
            >
              <FolderIcon size={12} />
            </button>
          </>
        )}
        <button
          className="cfile-btn ui-btn ui-btn--icon ui-btn--sm"
          data-tip={isMax ? tr('canvas.file.restore') : tr('canvas.file.maximize')}
          onClick={() => setMaximizedNode(isMax ? null : { frameId, nodeId: node.id })}
        >
          {isMax ? <RestoreIcon size={12} /> : <MaximizeIcon size={12} />}
        </button>
        {!isMax && (
          <>
            <button
              className={`cfile-btn cfile-pin ui-btn ui-btn--icon ui-btn--sm${node.pinned ? ' on' : ''}`}
              data-tip={node.pinned ? tr('canvas.file.unpin') : tr('canvas.file.pin')}
              onClick={() => togglePinNode(frameId, node.id)}
            >
              <PinIcon size={12} />
            </button>
            <button className="cfile-x ui-btn ui-btn--icon ui-btn--sm" data-tip={tr('canvas.menu.deleteNode')} onClick={() => removeNode(frameId, node.id)}>
              ×
            </button>
          </>
        )}
      </div>
      <div ref={lodBodyRef} className="cfile-body" data-lod={lod.mode !== 'live' ? lod.mode : undefined}>
        {pane.kind === 'code' && !heavy && <CodeView key={revision} filePath={pane.filePath} onDirtyChange={onDirtyChange} onEditingChange={onEditingChange} />}
        {viewPath && (
          <FilePreview
            // 重查看器（PDF / 3D）不按刷新号整个重挂：HeavyViewer 自己换票重开，不重问闸、就绪后回到原来的页码 / 视角（终审 B4）
            key={heavy ? undefined : revision}
            path={viewPath}
            active={(!!selected || isMax) && !hiddenByMax}
            maximized={isMax}
            zoom={isMax ? maxScale : undefined}
            revision={revision}
            budgetKey={viewerBudgetKey(frameId, node.id)}
            loop
            videoRef={videoRef}
          />
        )}
        {/* 没挂文件的图片节点：照旧给占位（原来由 CanvasImageViewer 自己出这一句） */}
        {pane.kind === 'image' && !pane.filePath && <div className="pane-placeholder">{tr('canvas.image.none')}</div>}
        {pane.kind === 'web' && (
          <div className="cfile-web-stack">
            {pane.companion && !companionOff && (
              <div className="cfile-companion">
                <PluginPanel
                  ctx={{ nodeId: node.id, frameId, projectId: frameProjectId, cwd: projectPath, props: { pluginId: pane.companion.pluginId, panelId: pane.companion.panelId } }}
                  embedded={{ params: pane.companion.props }}
                  onUnavailable={() => setCompanionOff(true)}
                />
              </div>
            )}
            <WebView key={revision}
              url={pane.url}
              frameId={frameId}
              nodeId={node.id}
              selected={selected}
              zoom={isMax ? maxScale : 1} onZoomChange={isMax ? setMaxScale : undefined}
              maximized={isMax}
              keepAlive={!!pane.companion && !companionOff}
            />
          </div>
        )}
      </div>
      <LodCover bodyRef={lodBodyRef} mode={lod.mode} url={lod.url} name={node.name || (pane.kind === 'code' && pane.filePath ? baseName(pane.filePath) : '') || ''} />
      <div className="cfile-rz" onMouseDown={startResize} />
    </div>
  )
}
