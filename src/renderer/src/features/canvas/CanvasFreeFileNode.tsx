import { useT } from '../../i18n.ts'
// 自由文件预览节点：不属于任何 Frame，直接浮在画布世界坐标上（拖知识库文件到画布任意位置生成）。
// 是 CanvasFileNode 的自由坐标版：世界坐标不用叠加 Frame 偏移，也没有「悬停子 Frame 转移归属」
// 这回事，所以没有直接复用那个组件，改成单独一份——两者共享同一套 CSS 类名，长得一样。
// 可不可写由节点自己带的标记决定，不是这个组件的立场：
//   知识库拖出来的 → readOnly（内容离开知识库目录不该被顺手改掉）
//   skill 面板拖出来的 → 可写，且保存走 writeVia 指定的通道（见下面 saveVia）

import { useState, useRef } from 'react'
import { useStore } from '../../store'
import { useHidingHolder, useMaximizeFlip } from '../workspace/useFlip.ts'
import { useBornMotion } from './bornMotion'
import { handleModuleMouseDown } from './dblClickMaximize'
import { armBlankDeselect } from './blankClickDeselectRun'
import type { CanvasNode } from '../../store'
import { CodeView } from '../editor/CodeView'
import { WebView } from '../web/WebView'
import { FilePreview } from '../preview/FilePreview'
import { viewerBudgetKey } from '../preview/budgetKey'
import { CodeIcon, ImageIcon, GlobeIcon, CopyIcon, PlayIcon, MusicIcon, CubeIcon, FileIcon, MaximizeIcon, RestoreIcon } from '../../ui/Icons'
import { previewOf, isHeavyPreview } from '../../../../shared/filePreview.ts'
import { baseName } from '../../../../shared/baseName.ts'
import { useIdleVideoPause } from './useIdleVideoPause'
import { liveMaximizedNode } from '../../store/canvas/selectors'
import { dropModuleOnTerminal } from './dropOnTerminal'
import { useCanvasDrag, useResizeDrag } from './useResizeDrag.ts'
import { startGroupDrag } from './groupDragRun.ts'
import { InlineNameInput } from '../../ui/InlineNameInput.tsx'
import { IDLE_VP } from './viewportDom'

export function CanvasFreeFileNode({
  node,
  selected,
  onSelect
}: {
  node: CanvasNode
  selected?: boolean
  onSelect?: (additive: boolean, ev?: React.MouseEvent) => void
}): JSX.Element | null {
  const tr = useT()
  const moveFreeNode = useStore((s) => s.moveFreeNode)
  const settleFreeNode = useStore((s) => s.settleFreeNode)
  const resizeFreeNode = useStore((s) => s.resizeFreeNode)
  const removeFreeNode = useStore((s) => s.removeFreeNode)
  const renameFreeNode = useStore((s) => s.renameFreeNode)
  const maximizedNode = useStore(liveMaximizedNode)
  const setMaximizedNode = useStore((s) => s.setMaximizedNode)
  /** 最大化后的显示比例（双指捏合调）。**只有最大化的那个用得上** */
  const maxScale = useStore((s) => s.maxScale)
  const setMaxScale = useStore((s) => s.setMaxScale)
  const isMax = !maximizedNode?.frameId && maximizedNode?.nodeId === node.id
  // 镜头只在自己最大化时要（算铺满屏幕的矩形）；其余时候选择器返回固定常量 —— 订阅整个镜头 = 平移每帧每个节点重渲染（P3）
  const vp = useStore((s) => (isMax ? s.canvas.viewport : IDLE_VP))
  const hold = useHidingHolder(maximizedNode ?? null)
  const hiddenByMax = !!hold && !(hold.nodeId === node.id)
  // 同 CanvasFileNode：看别处时暂停，省掉后台白解码
  const videoRef = useIdleVideoPause(!!selected && !hiddenByMax)
  // 最大化：世界坐标节点没有 Frame 偏移要减，比 CanvasFileNode 简单一档
  const maxStyle = ((): React.CSSProperties | null => {
    if (!isMax) return null
    const el = document.querySelector('.canvas-viewport') as HTMLElement | null
    const cw = el?.clientWidth ?? window.innerWidth
    const ch = el?.clientHeight ?? window.innerHeight
    return {
      left: -vp.x / vp.scale,
      top: -vp.y / vp.scale,
      width: cw / vp.scale,
      height: ch / vp.scale,
      zIndex: 200,
      // 最大化后的显示比例（双指捏合调）。**HTML 节点不吃这个**，
      // 它走 webview 自己的 setZoomFactor（见 canvas.css 那条）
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
  const [editing, setEditing] = useState(false)
  // skill 面板拖出来的文件走自己的写入口：那些文件在 `~/.claude/skills` 这类位置，
  // fs:writeTextFile 过 fsGuard（只认项目根和知识库根），保存会被挡下来。
  // 见 main/skillLibrary/write.ts 的文件头——那条口子有自己的、更窄的边界。
  const saveVia = node.writeVia === 'skill' ? window.api.skillLibrary.writeFile : undefined
  // 同 CanvasFileNode：旧的 PDF / 3D 代码节点渲染时升级成只读预览，不改存盘（spec 4.2「旧节点」）
  const heavy = !!node.pane && 'filePath' in node.pane && !!node.pane.filePath && isHeavyPreview(previewOf(node.pane.filePath))
  const pane = node.pane
  if (!pane) return null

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
  // 查看器与标题图标只问 previewOf（同 CanvasFileNode）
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
    // 多选里的一个：整组一起拖（groupDragRun.ts）
    if (startGroupDrag('p:' + node.id, e, beginDrag)) return
    const scale = useStore.getState().canvas.viewport.scale
    const sx = e.clientX
    const sy = e.clientY
    const x0 = node.x
    const y0 = node.y
    const onMove = (ev: MouseEvent): void => {
      moveFreeNode(node.id, x0 + (ev.clientX - sx) / scale, y0 + (ev.clientY - sy) / scale)
    }
    const onUp = (ev?: MouseEvent): void => {
      settleFreeNode(node.id) // 松手若与别的自由节点重叠则挪开（不避 Frame——自由节点允许压在 Frame 上）
      // 自由节点不属于任何 Frame，没有 projectId 可查——只能按路径前缀猜它是不是躺在
      // 某个项目根目录下面（跟 pathLinks.ts 的 relativeToProject 同一个惯用法，那边只认
      // activeProject 一个，这里要在全部项目里找，所以没直接复用那个函数）。
      // 猜不出（不在任何项目目录下、或者这节点根本不是文件/没有 absPath）就传 undefined，
      // dropModuleOnTerminal 会老实地什么都不插，只留移动。
      const projectPath = absPath
        ? useStore
            .getState()
            .projects.find((p) => absPath === p.path || absPath.startsWith(p.path + '/'))?.path
        : undefined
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
      resizeFreeNode(node.id, w0 + (ev.clientX - sx) / scale, h0 + (ev.clientY - sy) / scale)
    beginResize(onMove, () => {})
  }

  return (
    <div
      ref={rootRef}
      className={`cfile-node cfile-node-free${selected ? ' sel' : ''}${isMax ? ' is-max' : ''}`}
      data-node-id={node.id}
      /* 同 CanvasFileNode：只给角标选色相用 */
      data-kind={pane.kind}
      onMouseDownCapture={(e) => {
        if (handleModuleMouseDown(e, 'f:' + node.id, !!selected, isMax, () => setMaximizedNode({ nodeId: node.id }))) return
        armBlankDeselect(e, 'p:' + node.id, isMax) // 选中之前先记「按下前是否已选中」
        if (!(e.target as HTMLElement).closest('button, input')) onSelect?.(e.shiftKey, e)
      }}
      onMouseDown={(e) => e.stopPropagation()}
      style={
        maxStyle ??
        (hiddenByMax ? { left: node.x, top: node.y, width: node.w, height: node.h, visibility: 'hidden', pointerEvents: 'none' } : { left: node.x, top: node.y, width: node.w, height: node.h, ...(hold ? { visibility: 'visible', pointerEvents: 'auto' } as const : {}) })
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
              renameFreeNode(node.id, v || fileName) // 空 = 文件名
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
          <button
            className="cfile-btn ui-btn ui-btn--icon ui-btn--sm"
            data-tip={tr('canvas.file.copyPath')}
            onClick={() => void window.api.clipboard.writeText(absPath)}
          >
            <CopyIcon size={12} />
          </button>
        )}
        <button
          className="cfile-btn ui-btn ui-btn--icon ui-btn--sm"
          data-tip={isMax ? tr('canvas.file.restore') : tr('canvas.file.maximize')}
          onClick={() => setMaximizedNode(isMax ? null : { nodeId: node.id })}
        >
          {isMax ? <RestoreIcon size={12} /> : <MaximizeIcon size={12} />}
        </button>
        {!isMax && (
          <button className="cfile-x ui-btn ui-btn--icon ui-btn--sm" data-tip={tr('canvas.menu.deleteNode')} onClick={() => removeFreeNode(node.id)}>
            ×
          </button>
        )}
      </div>
      <div className="cfile-body">
        {pane.kind === 'code' && !heavy && (
          <CodeView filePath={pane.filePath} readOnly={node.readOnly} saveVia={saveVia} />
        )}
        {viewPath && (
          <FilePreview
            path={viewPath}
            active={(!!selected || isMax) && !hiddenByMax}
            maximized={isMax}
            zoom={isMax ? maxScale : undefined}
            budgetKey={viewerBudgetKey(undefined, node.id)}
            loop
            videoRef={videoRef}
          />
        )}
        {/* 没挂文件的图片节点：照旧给占位（原来由 CanvasImageViewer 自己出这一句） */}
        {pane.kind === 'image' && !pane.filePath && <div className="pane-placeholder">{tr('canvas.image.none')}</div>}
        {pane.kind === 'web' && (
          <WebView url={pane.url} free nodeId={node.id} selected={selected} zoom={isMax ? maxScale : 1} onZoomChange={isMax ? setMaxScale : undefined} maximized={isMax} />
        )}
      </div>
      <div className="cfile-rz" onMouseDown={startResize} />
    </div>
  )
}
