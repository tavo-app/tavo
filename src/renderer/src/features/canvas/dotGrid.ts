// 画布背景点阵的**分级（LOD）**。纯计算、零 import —— 能进 `node --test`。
//
// 为什么要分级（2026-10-08）：原来点距 = 26 × 缩放、点半径固定 1.4px，缩得越小点越密：
// 屏幕上的点覆盖率 1.0 倍 0.9% → 0.5 倍 3.6% → 0.3 倍 10% → 0.2 倍 23%，
// 背景整体被「刷亮 / 压暗」成一片灰（暗色每缩小一半提亮约 4 倍），缩到底时连点都看不出来了。
//
// 做法：屏幕点距 p 永远落在 [13, 26) px（缩放 ≥1 时不分级，维持原样 26 × 缩放）。
// 一格 = 2p，画 4 层同尺寸的点阵：
//   · 粗格（每格一个点，世界坐标 26·2^(n+1) 的整数倍）—— 不透明度 1
//   · 细格多出来的 3 组点（x 错半格 / y 错半格 / 都错）—— 不透明度 fade
// fade 取 ((p/13)² − 1) / 3：p=13 时 0（只剩粗格）、p=26 时 1（细格补满，正好等于下一档的粗格），
// **两档交接处完全连续**；而且「点的总不透明度 / 面积」恒等于 1.0 倍时的值 —— 背景平均亮度全程不变。
//
// 点的世界坐标是 26·2^n 的整数倍，逐档嵌套：缩小时细点淡出、粗点原地不动；放大时细点在粗点之间淡入。
// 镜头滑行（cameraGlide）要补间点阵的话，**关键帧也必须用这里的 dotGridStyle**，别再自己拼 background-*。

/** 世界坐标里的基础点距 */
export const DOT_PITCH = 26
/** 屏幕点距下限（px）：再密就换下一档（点距 ×2） */
export const DOT_MIN_PITCH = DOT_PITCH / 2

export interface DotGridLevel {
  /** 档位：0 = 原始点距；n = 世界点距 ×2^n */
  level: number
  /** 当前档屏幕上的细点距（px）；一格（background-size）是它的 2 倍 */
  pitch: number
  /** 细格那 3 组点的不透明度（0~1） */
  fade: number
}

export function dotGridLevel(scale: number): DotGridLevel {
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1
  const p0 = DOT_PITCH * s
  if (p0 >= DOT_PITCH) return { level: 0, pitch: p0, fade: 1 }
  let level = 0
  let pitch = p0
  while (pitch < DOT_MIN_PITCH) {
    pitch *= 2
    level++
  }
  const r = pitch / DOT_MIN_PITCH
  return { level, pitch, fade: Math.min(1, Math.max(0, (r * r - 1) / 3)) }
}

/**
 * `.canvas-viewport` 的行内样式。四层的顺序与 canvas.css 里 background-image 一致：
 * 粗格、细格-x、细格-y、细格-xy。圆点画在每格正中，所以位置要往回退半格（= pitch）。
 * `--grid-fade` 在 canvas.css 用 @property 注册成**不继承**：每帧改它不会让整棵画布子树重算样式。
 */
export function dotGridStyle(vp: { x: number; y: number; scale: number }): {
  backgroundSize: string
  backgroundPosition: string
  '--grid-fade': string
} {
  const { pitch: p, fade } = dotGridLevel(vp.scale)
  const cell = 2 * p
  const at = (dx: number, dy: number): string => `${vp.x + dx}px ${vp.y + dy}px`
  return {
    backgroundSize: `${cell}px ${cell}px`,
    backgroundPosition: [at(-p, -p), at(0, -p), at(-p, 0), at(0, 0)].join(', '),
    '--grid-fade': String(Math.round(fade * 1000) / 1000)
  }
}
