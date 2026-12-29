// 对「当前选中集合」的三个操作：删除 / 复制 / 聚焦。键盘（Delete · ⌘D · F）和多选右键菜单共用这一份，
// 原来写在 CanvasStage 的 keydown effect 里，菜单要用就得搬出来——别在两处各抄一遍（删除里有终端确认）。
import { t as tr } from '../../i18n.ts'
import { useStore } from '../../store'
import { collectLeaves } from '../../layout'
import { SCALE_MIN, SCALE_MAX } from './wheelPassthrough'
import { panelBusy } from '../plugins/panelBusy'
import { pluginPanelNodeOf } from '../plugins/panelBusyConfirm'

const HEAD_H = 34 // Frame 折叠时的视觉高度（与 CanvasStage / CanvasMiniMap 同值）
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))

/** 删除选中。终端单独收集：不能只从画布上抹掉，还得把底下的 shell 一起收了，否则 pty 变成孤儿。
 *  没有终端就直接删；有终端只弹一次汇总确认（逐个确认的话选了五个要点五次，人会开始无脑点）。
 *  返回 false = 选中里没有能删的东西（Frame 仍然不由选中集合批量删） */
export function deleteSelection(sel: readonly string[]): boolean {
  const st = useStore.getState()
  const terms: { fid: string; nid: string; leafId: string }[] = []
  const plain: string[] = []
  for (const k of sel) {
    if (k[0] === 'f') continue // Frame 仍然不由键盘删：里面可能装着一堆东西
    if (k[0] === 'n') {
      const [, fid, nid] = k.split(':')
      const leafId = st.canvas.frames.find((f) => f.id === fid)?.nodes.find((n) => n.id === nid)?.leafId
      if (leafId) {
        terms.push({ fid, nid, leafId })
        continue
      }
    }
    plain.push(k)
  }
  if (!plain.length && !terms.length) return false

  const wipe = (): void => {
    plain.forEach((k) => {
      if (k[0] === 's') st.removeShape(k.slice(2))
      else if (k[0] === 'n') {
        const [, fid, nid] = k.split(':')
        st.removeNode(fid, nid)
      } else if (k[0] === 'p') st.removeFreeNode(k.slice(2))
    })
    for (const t of terms) {
      st.removeNode(t.fid, t.nid)
      const tab = st.tabs.find((tb) => collectLeaves(tb.root).some((l) => l.id === t.leafId))
      if (tab) st.closeLeaf(tab.id, t.leafId)
    }
    st.clearCanvasSel()
  }

  // 插件面板节点：面板说自己还在忙（eas/panel.busy，panelBusy.ts）的，删掉会卸载 iframe、打断它——要先问（2026-10-19）。
  // 没有终端：有忙的才弹框；有终端：并进下面那个汇总确认框，多一句，不叠第二个框
  const busyPanels = plain.filter((k) => {
    if (k[0] !== 'n') return false
    const [, fid, nid] = k.split(':')
    const p = pluginPanelNodeOf(st.canvas.frames, fid, nid)
    return !!p && !!panelBusy(p.key)
  }).length
  const busyLine = busyPanels ? tr('canvas.stage.deleteSelPanelBusy', { n: busyPanels }) : ''
  if (!terms.length) {
    if (!busyPanels) { wipe(); return true }
    st.requestConfirm({ message: tr('canvas.stage.deleteSelPanelBusyOnly', { n: plain.length, busy: busyPanels }), confirmLabel: tr('canvas.common.delete'), danger: true, onConfirm: wipe })
    return true
  }
  void (async () => {
    const ptyIds = terms
      .map((t) => {
        for (const tb of st.tabs) {
          const leaf = collectLeaves(tb.root).find((l) => l.id === t.leafId)
          if (leaf?.pane.kind === 'terminal') return leaf.pane.ptyId
        }
        return null
      })
      .filter((x): x is string => !!x)
    const busy = ptyIds.length ? await window.api.pty.busyByIds(ptyIds).catch(() => ptyIds) : [] // 检查失败按「在忙」处理：走确认框，不静默关不掉
    const n = plain.length + terms.length
    st.requestConfirm({
      message: (busy.length
        ? tr('canvas.stage.deleteSelBusy', { n, busy: busy.length })
        : tr('canvas.stage.deleteSel', { n, terms: terms.length })) + (busyLine ? '\n' + busyLine : ''),
      confirmLabel: tr('canvas.common.delete'),
      // 带上「插件面板还在忙」那句时和其它忙碌确认一样回车不确认；只有终端时保持原样
      danger: !!busyLine,
      onConfirm: wipe
    })
  })()
  return true
}

/** 复制选中（节点、自由节点、图形各走各的复制） */
export function duplicateSelection(sel: readonly string[]): void {
  const st = useStore.getState()
  sel.forEach((k) => {
    if (k[0] === 'n') {
      const [, fid, nid] = k.split(':')
      st.duplicateNode(fid, nid)
    } else if (k[0] === 's') {
      const sh = st.canvas.shapes.find((s2) => s2.id === k.slice(2))
      if (sh)
        st.addShape({ type: sh.type, x: sh.x + 22, y: sh.y + 22, w: sh.w, h: sh.h, text: sh.text, color: sh.color })
    } else if (k[0] === 'p') st.duplicateFreeNode(k.slice(2))
  })
}

/** 把画面聚焦到选中内容（fit + 居中）。viewportEl 是画布视口元素（取可见尺寸） */
export function focusSelection(sel: readonly string[], el: HTMLElement | null): void {
  const st = useStore.getState()
  const cv = st.canvas
  const boxes: { x: number; y: number; w: number; h: number }[] = []
  sel.forEach((k) => {
    if (k[0] === 's') {
      const sh = cv.shapes.find((s2) => s2.id === k.slice(2))
      if (sh) boxes.push({ x: Math.min(sh.x, sh.x + sh.w), y: Math.min(sh.y, sh.y + sh.h), w: Math.abs(sh.w), h: Math.abs(sh.h) })
    } else if (k[0] === 'f') {
      const fr = cv.frames.find((x) => x.id === k.slice(2))
      if (fr) boxes.push({ x: fr.x, y: fr.y, w: fr.w, h: fr.collapsed ? HEAD_H : fr.h })
    } else if (k[0] === 'n') {
      const [, fid, nid] = k.split(':')
      const fr = cv.frames.find((x) => x.id === fid)
      const n = fr?.nodes.find((x) => x.id === nid)
      if (fr && n) boxes.push({ x: fr.x + n.x, y: fr.y + n.y, w: n.w, h: n.h })
    } else if (k[0] === 'p') {
      const n = cv.freeNodes.find((x) => x.id === k.slice(2))
      if (n) boxes.push({ x: n.x, y: n.y, w: n.w, h: n.h })
    }
  })
  if (!boxes.length || !el) return
  const x1 = Math.min(...boxes.map((b) => b.x))
  const y1 = Math.min(...boxes.map((b) => b.y))
  const x2 = Math.max(...boxes.map((b) => b.x + b.w))
  const y2 = Math.max(...boxes.map((b) => b.y + b.h))
  const pad = 80
  const sc = clamp(Math.min(el.clientWidth / (x2 - x1 + pad * 2), el.clientHeight / (y2 - y1 + pad * 2)), SCALE_MIN, SCALE_MAX)
  st.setViewport(
    { scale: sc, x: el.clientWidth / 2 - ((x1 + x2) / 2) * sc, y: el.clientHeight / 2 - ((y1 + y2) / 2) * sc },
    { glide: true } // 「跳过去」类入口：镜头滑过去（cameraGlide.ts，应急关闭见该文件头）
  )
}
