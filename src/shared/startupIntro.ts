// 启动开场：主进程与开场页之间的两个消息体。
export interface IntroPoint { x: number; y: number }
/** 主界面能用了。chase = 要不要变成指针去追鼠标；mouse = 主进程这一刻量到的位置（页面自己收到过移动就用自己的） */
export interface IntroReady { chase: boolean; mouse: IntroPoint | null }
/** 播完了。at = 指针落在哪；click = 飞行途中用户点的那一下，要转交给主界面 */
export interface IntroDone { at: IntroPoint | null; click: IntroPoint | null }

const point = (v: unknown): IntroPoint | null => {
  const p = v as IntroPoint | null
  return p && typeof p === 'object' && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.y >= 0 ? { x: Math.round(p.x), y: Math.round(p.y) } : null
}
export const readIntroDone = (v: unknown): IntroDone => ({ at: point((v as IntroDone | null)?.at), click: point((v as IntroDone | null)?.click) })
