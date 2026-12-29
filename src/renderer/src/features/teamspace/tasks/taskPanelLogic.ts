// 任务面板开合的纯逻辑：面板自己的状态（taskPanelStore）必须与右侧面板仲裁点（store/rightPanel.ts 的 'task'）一致。
// 仲裁可能拒绝（当前视图没有这个面板）或事后把它顶掉（别的面板打开），所以：
//   - 打开：先请求仲裁，**仲裁真的给了 'task' 才**写面板状态；
//   - 被顶掉：watchRightPanelForTask 监听到 rightPanel 离开 'task' 就把面板状态关掉（TaskPanel 挂载时调用）。
// 依赖通过 bridge 注入（真实实现见 taskPanelActions.ts），这样不用加载整个 zustand store 就能 node --test。
import { dispatchPanel, getPanelState, type PanelAction } from './taskPanelStore.ts'

export interface RightPanelBridge {
  /** 当前右侧面板（'none' | 'more' | 'assistant' | 'task'） */
  current: () => string
  open: () => void
  close: () => void
  /** 当前视图不允许这个面板（看板 / 甘特）时，把视图切到画布；返回切换后是否已在画布 */
  ensureCanvas: () => boolean
  subscribe: (cb: () => void) => () => void
}

/** 打开类动作：仲裁拒绝（空操作）时面板状态保持原样。返回是否真的打开了 */
export function openViaArbiter(bridge: RightPanelBridge, a: PanelAction): boolean {
  bridge.open()
  if (bridge.current() !== 'task') {
    // 仲裁拒绝多半是看板 / 甘特视图：先切到画布再开一次；切不动就保持 closed
    if (!bridge.ensureCanvas()) return false
    bridge.open()
    if (bridge.current() !== 'task') return false
  }
  dispatchPanel(a)
  return true
}

export function closeViaArbiter(bridge: RightPanelBridge): void {
  dispatchPanel({ type: 'close' })
  bridge.close()
}

/** 一旦 rightPanel 离开 'task'（被别的面板顶掉 / 被关），同步把面板状态关掉；返回取消函数 */
export function watchRightPanelForTask(bridge: RightPanelBridge): () => void {
  const align = (): void => { if (bridge.current() !== 'task' && getPanelState().open) dispatchPanel({ type: 'close' }) }
  // 挂载时先对齐一次：看板 ↔ 画布切换会卸载 / 重挂 TaskPanel，期间仲裁点可能已经不是 'task'，而面板状态（模块级）还开着
  align()
  return bridge.subscribe(align)
}
