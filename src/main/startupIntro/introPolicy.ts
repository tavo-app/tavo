// 启动开场播不播（纯函数，有单测）。
export interface IntroFacts {
  /** 设置 · 外观 · 启动动画 */
  enabled: boolean
  guiding: boolean
  /** 这次进程里已经建过主窗口了（关窗再点 Dock 图标、闲置换窗） */
  opened: boolean
  /** 安静的验收 / 冒烟实例。三百多个脚本一启动就去点界面，默认不播 */
  quiet: boolean
  /** 没打包且 EAS_VERIFY_INTRO=1：专门验开场的脚本 */
  forced: boolean
  reducedMotion: boolean
  /** 本机档位是低：多一个进程和一次合成都省掉 */
  lowTier: boolean
}
export function introAllowed(f: IntroFacts): boolean {
  if (!f.enabled || f.guiding || f.opened || f.reducedMotion || f.lowTier) return false
  return !f.quiet || f.forced
}
