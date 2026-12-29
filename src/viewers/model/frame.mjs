// 3D 查看器的自动取景与朝向（文件预览适配器 Task 5）：纯数学，不引 three，node 里直接测（frame.test.mjs）。

const FALLBACK_FOV = 45
const DIR = (() => {
  const n = Math.hypot(1, 0.6, 1)
  return [1 / n, 0.6 / n, 1 / n] // 从右前上方看过去
})()
const finite = (a) => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite)

/**
 * 按包围盒摆相机：盒子空 / 含非有限数 → 目标 [0,0,0]、半径 1；否则目标 = 盒心、半径 = 对角线 / 2（退化成 0 时取 1）。
 * 视野取竖直与水平里较窄的那一半：half = min(fov/2, atan(tan(fov/2) × aspect))，distance = radius / sin(half) × 1.1，
 * 方向 normalize(1, 0.6, 1)；near = distance / 100，far = distance × 100。fov / aspect 坏了按 45° / 1 算，绝不出 NaN。
 */
export function frameCamera(box, fovDeg, aspect) {
  const min = box?.min, max = box?.max
  let target = [0, 0, 0], radius = 1
  if (finite(min) && finite(max) && min.every((v, i) => v <= max[i])) {
    target = min.map((v, i) => (v + max[i]) / 2)
    const r = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2
    radius = r > 0 && Number.isFinite(r) ? r : 1
  }
  const fov = Number.isFinite(fovDeg) && fovDeg > 0 && fovDeg < 180 ? fovDeg : FALLBACK_FOV
  const asp = Number.isFinite(aspect) && aspect > 0 ? aspect : 1
  const v = (fov * Math.PI) / 360 // 竖直半视角
  const half = Math.min(v, Math.atan(Math.tan(v) * asp))
  const distance = (radius / Math.sin(half)) * 1.1
  return {
    position: target.map((t, i) => t + DIR[i] * distance),
    target,
    distance,
    near: distance / 100,
    far: distance * 100
  }
}

/** 朝向（计划层取法 8）：STL 多半是 CAD 导出、Z 朝上 → 绕 X 转 −90° 变成 three 的 Y 朝上；其余格式按作者的轴不动。 */
export function upAxisRotationX(format) {
  return format === 'stl' ? -Math.PI / 2 : 0
}
