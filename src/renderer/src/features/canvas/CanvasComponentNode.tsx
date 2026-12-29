import { useT } from '../../i18n.ts'
import {PluginLogo} from './pluginLogos'
import { panelBusyKey } from '../plugins/panelBusy'
import { confirmPanelInterrupt } from '../plugins/panelBusyConfirm'
import {useEffect} from 'react'
import type {PluginInfo} from '../../../../shared/types'
// 画布组件节点（画布独有）：按 node.component.type 查注册表渲染，Frame 注入 projectId/cwd。
// 外壳（头部/拖动/resize）复用文件预览节点的 .cfile-* 样式。

import { useState, useRef } from 'react'
import { useStore } from '../../store'
import { useHidingHolder, useMaximizeFlip } from '../workspace/useFlip.ts'
import { useBornMotion } from './bornMotion'
import type { CanvasNode, CanvasFrame } from '../../store'
import { handleModuleMouseDown } from './dblClickMaximize'
import { armBlankDeselect } from './blankClickDeselectRun'
import { getCanvasComponent } from './components/registry'
import { makeSubframeDrop } from './subframeDrop'
import { MaximizeIcon, RestoreIcon } from '../../ui/Icons'
import { liveMaximizedNode } from '../../store/canvas/selectors'
import { dropModuleOnTerminal } from './dropOnTerminal'
import { useCanvasDrag, useResizeDrag } from './useResizeDrag.ts'
import { startGroupDrag } from './groupDragRun.ts'
import { InlineNameInput } from '../../ui/InlineNameInput.tsx'
import { collectLeaves } from '../../layout'
import { chatRefOf, dockPluginBackConfirmed } from '../agentChat/pluginPanelEntry'
import { IDLE_VP } from './viewportDom'

export function CanvasComponentNode({
  frame,
  node,
  selected,
  onSelect
}: {
  frame: CanvasFrame
  node: CanvasNode
  selected?: boolean
  onSelect?: (additive: boolean, ev?: React.MouseEvent) => void
}): JSX.Element | null {
  const tr = useT()
  const pluginId=node.component?.type==='plugin-panel'?node.component.props?.pluginId:undefined
  const [plugin,setPlugin]=useState<PluginInfo|null>(null)
  // 「还在忙」确认框里的名字：和标题栏一致取节点名（右键删除 / 键盘删除走 panelBusyConfirm.pluginPanelNodeOf，也是节点名）
  const panelName = node.name || plugin?.displayName || (typeof pluginId === 'string' ? pluginId : '')
  useEffect(()=>{let live=true;setPlugin(null);if(typeof pluginId==='string')void window.api.plugins.list().then(items=>{if(live)setPlugin(items.find(p=>p.id===pluginId)??null)}).catch(()=>{});return()=>{live=false}},[pluginId])
  // 从某条对话的侧面板「移到画布」的节点（P2 Task 13，props.dockOf = 那条对话的 leafId）：那条对话还接着这个插件 → 标题栏出「↙ 收回到侧面板」。
  // 插件已从对话移除 / 对话关了就不出（节点照旧是个普通面板）。selector 只返回布尔值
  const dockOf = node.component?.type === 'plugin-panel' && typeof node.component.props?.dockOf === 'string' ? node.component.props.dockOf : undefined
  const dockAttached = useStore((s) => {
    if (!dockOf || typeof pluginId !== 'string') return false
    for (const t of s.tabs) {
      const l = collectLeaves(t.root).find((x) => x.id === dockOf)
      if (l) return l.pane.kind === 'agent' && (l.pane.pluginIds ?? []).includes(pluginId)
    }
    return false
  })
  // 只订阅「闪的是不是我」（同 CanvasFileNode）：开面板入口落到移出节点 / 自动开撞上已有节点时闪一下（.cfile-node.flash）
  const flashing = useStore((s) => s.flashNodeId === node.id)
  const moveNode = useStore((s) => s.moveNode)
  const settleNode = useStore((s) => s.settleNode)
  const resizeNode = useStore((s) => s.resizeNode)
  const settleResize = useStore((s) => s.settleResize)
  const removeNode = useStore((s) => s.removeNode)
  const maximizedNode = useStore(liveMaximizedNode)
  const setMaximizedNode = useStore((s) => s.setMaximizedNode)
  /** 最大化后的显示比例（双指捏合调）。**只有最大化的那个用得上** */
  const maxScale = useStore((s) => s.maxScale)
  const isMax = maximizedNode?.frameId === frame.id && maximizedNode?.nodeId === node.id
  // 镜头只在自己最大化时要（算铺满屏幕的矩形）；其余时候选择器返回固定常量 —— 订阅整个镜头 = 平移每帧每个节点重渲染（P3）
  const vp = useStore((s) => (isMax ? s.canvas.viewport : IDLE_VP))
  const hold = useHidingHolder(maximizedNode ?? null)
  const hiddenByMax = !!hold && !(hold.frameId === frame.id && hold.nodeId === node.id)
  const maxStyle = ((): React.CSSProperties | null => {
    if (!isMax) return null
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

  const rootRef = useRef<HTMLDivElement>(null)
  const beginResize = useResizeDrag()
  // 拖动节点同样要让 iframe 让出指针（2026-09-29：插件 iframe 始终接收指针后，划过面板会丢 mouseup）
  const beginDrag = useCanvasDrag()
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
  const [editing, setEditing] = useState(false)
  const project = useStore((s) => s.projects.find((p) => p.id === frame.projectId))
  const comp = node.component
  const def = comp ? getCanvasComponent(comp.type) : undefined
  if (!comp || !def) return null

  const startDrag = (e: React.MouseEvent): void => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return
    e.stopPropagation()
    e.preventDefault()
    // 选中由根节点的 onMouseDownCapture 统一处理
    // 多选里的一个：整组一起拖（groupDragRun.ts）
    if (startGroupDrag('n:' + frame.id + ':' + node.id, e, beginDrag)) return
    const scale = useStore.getState().canvas.viewport.scale
    const sx = e.clientX
    const sy = e.clientY
    const x0 = node.x
    const y0 = node.y
    const drop = makeSubframeDrop(frame.id, node.id)
    const onMove = (ev: MouseEvent): void => {
      drop.track(ev.clientX, ev.clientY)
      if (drop.done) return
      moveNode(frame.id, node.id, x0 + (ev.clientX - sx) / scale, y0 + (ev.clientY - sy) / scale)
    }
    const onUp = (ev?: MouseEvent): void => {
      drop.end()
      if (!drop.done) settleNode(frame.id, node.id)
      // 落到终端 → 插它所属项目的根路径（project 已经在组件顶部按 frame.projectId 解出来了）
      // 只有真松手才有落点；失焦 / Escape / 丢了 mouseup 收尾时不插
      if (ev) dropModuleOnTerminal(ev, project?.path)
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
      resizeNode(frame.id, node.id, w0 + (ev.clientX - sx) / scale, h0 + (ev.clientY - sy) / scale)
    beginResize(onMove, () => {
      settleResize(frame.id, node.id) // 松手让位，见 canvas/layout.ts 的 pushDownOverlaps
    })
  }

  return (
    <div
      ref={rootRef}
      className={`cfile-node${selected ? ' sel' : ''}${isMax ? ' is-max' : ''}${flashing ? ' flash' : ''}`}
      data-node-id={node.id}
      data-frame-id={frame.id}
      /* 同 CanvasFileNode：只给角标选色相用 */
      data-kind={`c-${node.component?.type ?? ''}`}
      onMouseDownCapture={(e) => {
        if (handleModuleMouseDown(e, 'n:' + frame.id + ':' + node.id, !!selected, isMax, () => setMaximizedNode({ frameId: frame.id, nodeId: node.id }))) return
        armBlankDeselect(e, 'n:' + frame.id + ':' + node.id, isMax) // 选中之前先记「按下前是否已选中」
        if (comp.type === 'plugin-panel' || !(e.target as HTMLElement).closest('button, input')) onSelect?.(e.shiftKey, e)
      }}
      // 冒泡阶段拦下，避免冒泡到 canvas-viewport 触发框选（其 onUp 会 clearCanvasSel 清掉选中）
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
          {plugin?<PluginLogo name={plugin.name} brandColor={plugin.brandColor} iconDataUrl={plugin.iconDataUrl} eas={plugin.cli === 'eas'} size={20} radius={4}/>:<def.Icon size={13} />}
        </span>
        {editing ? (
          <InlineNameInput
            className="cfile-rename"
            initial={node.name ?? def.name}
            onMouseDown={(e) => e.stopPropagation()}
            onCommit={(v) => {
              renameNode(frame.id, node.id, v || def.name) // 空 = 组件名
              setEditing(false)
            }}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <span className="cfile-title" data-tip={def.name}>
            {node.name ?? def.name}
          </span>
        )}
        {dockAttached && dockOf && typeof pluginId === 'string' && !isMax && (
          <button type="button" className="ui-btn ui-btn--sm cfile-dockback" data-dock-back="1" data-tip={tr('chat.plug.dockBackDesc')}
            onClick={() => { const ref = chatRefOf(dockOf); if (ref) dockPluginBackConfirmed(ref, pluginId, panelName, tr) }}>
            ↙ {tr('chat.plug.dockBack')}
          </button>
        )}
        <button
          className="cfile-btn ui-btn ui-btn--icon ui-btn--sm"
          data-tip={isMax ? tr('canvas.file.restore') : tr('canvas.file.maximize')}
          onClick={() => setMaximizedNode(isMax ? null : { frameId: frame.id, nodeId: node.id })}
        >
          {isMax ? <RestoreIcon size={12} /> : <MaximizeIcon size={12} />}
        </button>
        {!isMax && (
          <button className="cfile-x ui-btn ui-btn--icon ui-btn--sm" data-tip={tr('canvas.comp.delete')}
            // 插件面板节点：面板说自己还在忙（eas/panel.busy，panelBusy.ts）就先确认——关掉节点会卸载 iframe、打断它；其余组件照旧直接关
            onClick={() => typeof pluginId === 'string'
              ? confirmPanelInterrupt(panelBusyKey({ nodeId: node.id, pluginId }), panelName, 'close', tr, () => removeNode(frame.id, node.id))
              : removeNode(frame.id, node.id)}>
            ×
          </button>
        )}
      </div>
      <div className="cfile-body">
        {def.render({
          nodeId: node.id,
          frameId: frame.id,
          projectId: frame.projectId,
          cwd: project?.path ?? '',
          props: comp.props,
          maximized: isMax
        })}
      </div>
      <div className="cfile-rz" onMouseDown={startResize} />
    </div>
  )
}
