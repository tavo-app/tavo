// 输入框右键菜单的动作白名单。渲染层（ui/EditContextMenu.tsx）与主进程（fs.ts 的 `edit:exec`）共用这一份，
// 通道上只许传这六个动作名、不带任何别的参数 —— 两边各写一份字面量，迟早会有一边多出一个动作而另一边不认。
export const EDIT_ACTIONS = ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'] as const
export type EditAction = (typeof EDIT_ACTIONS)[number]

export function isEditAction(x: unknown): x is EditAction {
  return typeof x === 'string' && (EDIT_ACTIONS as readonly string[]).includes(x)
}
