// 角色头像的脸形。纯数据 + 纯函数，不碰 DOM —— 每个内置角色一个简单形状当脸，加团子的竖眼和右上角的耳灯。
// 设计稿：docs/reports/2026-11-26-角色头像-样张-v3.html（用户选的「彩色 · 体积」）。
//
// 坐标是 24×24 的格子（和 ui/Icons.tsx 同一套画框）。脸由几块实心形状拼成，眼睛和灯位那圈缝是镂空，
// 由 RoleFace.tsx 用遮罩挖掉。同色的角色有两对（架构师 / 文案、资料员 / 交互），所以身份靠形状认，不靠颜色。
// 认不出的 id（自建角色、插件岗位、没选角色）一律是团子脸。
import type { DangoFrame } from './dangoGrid.ts'

export type FacePart =
  | { k: 'circle'; cx: number; cy: number; r: number }
  | { k: 'ellipse'; cx: number; cy: number; rx: number; ry: number }
  | { k: 'rect'; x: number; y: number; w: number; h: number; r: number }
  /** 路径只用绝对坐标的 M / L / Q / C / Z。stroke = 同色描边的线宽（把尖角描圆）；line = 只描边不填充 */
  | { k: 'path'; d: string; stroke?: number; line?: boolean }

export interface FaceBox { x: number; y: number; w: number; h: number; r: number }
interface FaceEye { cx: number; cy: number; w: number; h: number }
export interface RoleFaceShape {
  id: string
  parts: readonly FacePart[]
  eyes: readonly [FaceEye, FaceEye]
  /** 耳灯的中心 */
  light: readonly [number, number]
  /** 在跑时眼睛往一边看的距离。脸窄的收小一些，眼睛才不会贴到脸的边缘或灯位 */
  look: number
}

const LIGHT_SIZE = 5
const LIGHT_RADIUS = 1.3
const LIGHT_GAP = 0.9
const BLINK_HEIGHT = 1.9
const BLINK_DROP = 0.4

const num = (v: number): number => +v.toFixed(2)

/** 圆角多边形：每个顶点各自的圆角半径，角用二次曲线带过；边太短时圆角让到边长的一半 */
function roundPoly(points: ReadonlyArray<readonly [number, number]>, radii: readonly number[]): string {
  const n = points.length
  let d = ''
  for (let i = 0; i < n; i++) {
    const v = points[i], prev = points[(i - 1 + n) % n], next = points[(i + 1) % n]
    const unit = (p: readonly [number, number]): [number, number, number] => { const dx = p[0] - v[0], dy = p[1] - v[1], len = Math.hypot(dx, dy); return [dx / len, dy / len, len] }
    const [ax, ay, alen] = unit(prev), [bx, by, blen] = unit(next)
    const angle = Math.acos(Math.max(-1, Math.min(1, ax * bx + ay * by)))
    const t = Math.min(radii[i] / Math.tan(angle / 2), alen / 2, blen / 2)
    d += `${i ? 'L' : 'M'}${num(v[0] + ax * t)} ${num(v[1] + ay * t)}Q${num(v[0])} ${num(v[1])} ${num(v[0] + bx * t)} ${num(v[1] + by * t)}`
  }
  return d + 'Z'
}

const eye = (cx: number, cy: number, w = 2.6, h = 5.2): FaceEye => ({ cx, cy, w, h })
const face = (parts: FacePart[], eyes: [FaceEye, FaceEye], light: [number, number], look = 1.1): Omit<RoleFaceShape, 'id'> => ({ parts, eyes, light, look })

const FACES = new Map<string, Omit<RoleFaceShape, 'id'>>([
  // 全栈工程师 —— 圆：什么都接得住
  ['e2e', face([{ k: 'circle', cx: 12, cy: 12.4, r: 9.6 }], [eye(9.1, 12.4), eye(14.3, 12.4)], [18.6, 5.2])],
  // 架构师 —— 房子
  ['scout', face([{ k: 'path', d: roundPoly([[11.6, 2.4], [21, 9.8], [21, 21.6], [2.4, 21.6], [2.4, 9.8]], [2.2, 2.6, 3.6, 3.6, 2.6]) }], [eye(8.9, 14.8), eye(14.1, 14.8)], [18.2, 5.2])],
  // 资料员 —— 折角的纸（折角在左上，右上留给耳灯）
  ['fetcher', face([{ k: 'path', d: roundPoly([[9.6, 2.4], [19.6, 2.4], [19.6, 22.2], [3.8, 22.2], [3.8, 8.2]], [1.6, 3.2, 3.2, 3.2, 1.6]) }], [eye(9, 14), eye(14.2, 14)], [18.4, 4])],
  // 开发工程师 —— 两头尖的六边形（代码的尖括号）
  ['builder', face([{ k: 'path', d: roundPoly([[1.4, 12.6], [6.4, 4.8], [17, 4.8], [22, 12.6], [17, 20.4], [6.4, 20.4]], [1.5, 2.6, 2.6, 1.5, 2.6, 2.6]) }], [eye(9, 12.8), eye(14.2, 12.8)], [18, 5])],
  // 测试工程师 —— 放大镜
  ['inspector', face([{ k: 'circle', cx: 10.2, cy: 11, r: 8.4 }, { k: 'path', d: 'M16.2 17L20.2 21', stroke: 4.8, line: true }], [eye(7.6, 11.2), eye(12.6, 11.2)], [16.6, 4.8])],
  // 集成工程师 —— 两个圆并成一个，一边一只眼
  ['merger', face([{ k: 'circle', cx: 7.4, cy: 12.8, r: 6.4 }, { k: 'circle', cx: 16.2, cy: 12.8, r: 6.4 }, { k: 'ellipse', cx: 11.8, cy: 12.8, rx: 3.6, ry: 5.1 }], [eye(7.4, 12.8), eye(15.8, 12.8)], [19.6, 6.4])],
  // 交互设计师 —— 指针
  ['prototyper', face([{ k: 'path', d: roundPoly([[2.4, 3], [22, 10.2], [9, 22.6]], [1.6, 3.4, 3.4]) }], [eye(8.6, 11.8, 2.4, 4.6), eye(12.8, 11.8, 2.4, 4.6)], [17.6, 6.2], 0.6)],
  // 文案策划 —— 羽毛（尖朝左上）
  ['writer', face([{ k: 'path', d: 'M3.6 3.6C3.6 14.4 9.8 21 20.8 21C20.8 10 14.4 3.6 3.6 3.6Z', stroke: 1.3 }], [eye(9.6, 13.4), eye(14, 13.4)], [17.8, 6.6], 0.9)],
  // 视觉设计师 —— 四角星
  ['illustrator', face([{ k: 'path', d: 'M11.6 2C14.2 7 17.2 10 22.2 12.6C17.2 15.2 14.2 18.2 11.6 23.2C9 18.2 6 15.2 1 12.6C6 10 9 7 11.6 2Z', stroke: 1.6 }], [eye(9.4, 12.8, 2.4, 4.6), eye(13.8, 12.8, 2.4, 4.6)], [17.8, 6.4])],
  // 运维工程师 —— 横着的圆角方（机柜）
  ['runner', face([{ k: 'rect', x: 1.8, y: 5.6, w: 20, h: 14.4, r: 4.8 }], [eye(8.4, 12.8), eye(15, 12.8)], [18.8, 5.4])],
  ['dango', face([{ k: 'rect', x: 2.8, y: 6.2, w: 18.4, h: 15.8, r: 5.8 }, { k: 'circle', cx: 7.2, cy: 6.6, r: 2.9 }], [eye(9, 14.2), eye(14.6, 14.2)], [17, 5.4])],
  // 胶囊
  ['pill', face([{ k: 'rect', x: 5.2, y: 2.8, w: 13.6, h: 19.4, r: 6.8 }], [eye(9.5, 13), eye(14.5, 13)], [18.4, 5.4])],
  // 盾 —— 守门、把关
  ['shield', face([{ k: 'path', d: 'M5.6 4.4L18.4 4.4Q20.4 4.4 20.4 6.4L20.4 11.6C20.4 16.6 16.8 20.2 12 22.4C7.2 20.2 3.6 16.6 3.6 11.6L3.6 6.4Q3.6 4.4 5.6 4.4Z' }], [eye(9.3, 11.4), eye(14.7, 11.4)], [18.6, 5.2], 0.9)],
  // 云
  ['cloud', face([{ k: 'circle', cx: 7.8, cy: 13.6, r: 4.9 }, { k: 'circle', cx: 12.6, cy: 10.4, r: 5.9 }, { k: 'circle', cx: 17.2, cy: 13.8, r: 4.4 }, { k: 'rect', x: 2.9, y: 12.8, w: 18.7, h: 7.6, r: 3.8 }], [eye(9.6, 15), eye(14.8, 15)], [18.8, 6])],
  // 气泡 —— 沟通、答疑
  ['bubble', face([{ k: 'rect', x: 2.6, y: 4.2, w: 18.8, h: 13.6, r: 5.2 }, { k: 'path', d: 'M6.4 16.4L6 21.4L11.6 17Z', stroke: 1.4 }], [eye(9.2, 11.4), eye(14.8, 11.4)], [19.4, 4.8])],
  // 幽灵 —— 下摆是三段圆弧（别改成尖齿：那样太像街机游戏里的鬼）
  ['ghost', face([{ k: 'path', d: 'M4.4 12.2C4.4 6.8 7.6 3.2 12 3.2C16.4 3.2 19.6 6.8 19.6 12.2L19.6 19.4C19.6 22.2 14.53 22.2 14.53 19.4C14.53 22.2 9.47 22.2 9.47 19.4C9.47 22.2 4.4 22.2 4.4 19.4Z', stroke: 0.8 }], [eye(9.4, 11.8), eye(14.6, 11.8)], [18.4, 5.2])],
  // 铃铛 —— 提醒、值守
  ['bell', face([{ k: 'path', d: 'M6.3 16.2C6.3 9.2 7.6 4.4 12 4.4C16.4 4.4 17.7 9.2 17.7 16.2L20 18.4L4 18.4Z', stroke: 1.4 }, { k: 'circle', cx: 12, cy: 20.4, r: 2 }], [eye(9.8, 12.2, 2.4, 4.8), eye(14.2, 12.2, 2.4, 4.8)], [18.2, 5.4])],
  // 宝石
  ['gem', face([{ k: 'path', d: roundPoly([[6.8, 4.4], [17.2, 4.4], [21.6, 10], [12, 22.4], [2.4, 10]], [1.8, 1.8, 2.4, 2.4, 2.4]) }], [eye(9.5, 11.2, 2.4, 4.8), eye(14.5, 11.2, 2.4, 4.8)], [18.8, 4.8])],
  // 心
  ['heart', face([{ k: 'path', d: 'M12 21.6C5.4 16.6 2.8 12.8 2.8 9.2C2.8 6.2 5.1 4 7.9 4C9.7 4 11.2 4.9 12 6.4C12.8 4.9 14.3 4 16.1 4C18.9 4 21.2 6.2 21.2 9.2C21.2 12.8 18.6 16.6 12 21.6Z', stroke: 1 }], [eye(9.3, 10.6), eye(14.7, 10.6)], [19, 4.8], 0.6)],
  // 四叶草 —— 灯落在上、右两片叶子之间的凹处
  ['clover', face([{ k: 'circle', cx: 12, cy: 7.6, r: 4.7 }, { k: 'circle', cx: 16.8, cy: 12.4, r: 4.7 }, { k: 'circle', cx: 12, cy: 17.2, r: 4.7 }, { k: 'circle', cx: 7.2, cy: 12.4, r: 4.7 }, { k: 'circle', cx: 12, cy: 12.4, r: 4.2 }], [eye(9.7, 12.5, 2.4, 4.8), eye(14.3, 12.5, 2.4, 4.8)], [18.6, 5.6])],
  // 徽章 —— 八个角的印章
  ['badge', face([{ k: 'path', d: 'M12 2.8L14.87 5.47L18.79 5.61L18.93 9.53L21.6 12.4L18.93 15.27L18.79 19.19L14.87 19.33L12 22L9.13 19.33L5.21 19.19L5.07 15.27L2.4 12.4L5.07 9.53L5.21 5.61L9.13 5.47Z', stroke: 1.5 }], [eye(9.4, 12.5), eye(14.6, 12.5)], [18.8, 5.4])],
  // 皇冠 —— 灯就是右边那个尖上的宝石
  ['crown', face([{ k: 'path', d: roundPoly([[2.8, 7.4], [7.8, 11.6], [12, 4.4], [16.2, 11.6], [21.2, 7.4], [19.6, 20.2], [4.4, 20.2]], [1.2, 1, 1.6, 1, 1.2, 2.6, 2.6]), stroke: 0.8 }], [eye(9.4, 15.4, 2.4, 4.4), eye(14.6, 15.4, 2.4, 4.4)], [19.8, 5.2])],
  // 火苗
  ['flame', face([{ k: 'path', d: 'M12.8 2.6C13.4 6.4 18.6 9 18.6 14.4C18.6 18.8 15.7 21.9 12 21.9C8.3 21.9 5.4 18.8 5.4 14.8C5.4 11.6 7.1 9.6 8.5 7.9C8.9 10 10 11 11 10.8C11.5 8.2 11.8 5 12.8 2.6Z', stroke: 1.1 }], [eye(9.6, 15.6, 2.4, 4.8), eye(14.4, 15.6, 2.4, 4.8)], [18.6, 6])],
  // 定位针
  ['pin', face([{ k: 'path', d: 'M12 22.4C8.2 17.8 4.6 14.2 4.6 10C4.6 5.9 7.9 2.8 12 2.8C16.1 2.8 19.4 5.9 19.4 10C19.4 14.2 15.8 17.8 12 22.4Z', stroke: 1 }], [eye(9.4, 10.6), eye(14.6, 10.6)], [19, 4.4])],
  // 烧瓶 —— 瓶口、瓶颈、瓶身三块拼的
  ['flask', face([{ k: 'rect', x: 8.2, y: 2.6, w: 7.6, h: 2.4, r: 1.2 }, { k: 'rect', x: 9.5, y: 3.4, w: 5, h: 6.4, r: 0.6 }, { k: 'path', d: roundPoly([[9.5, 8.2], [14.5, 8.2], [20.8, 19], [19.2, 21.8], [4.8, 21.8], [3.2, 19]], [0.6, 0.6, 2, 2, 2, 2]) }], [eye(9.6, 16.4, 2.4, 4.6), eye(14.4, 16.4, 2.4, 4.6)], [18.8, 6.2])],
  // 饭团 —— 圆角三角
  ['onigiri', face([{ k: 'path', d: roundPoly([[12, 2.6], [22, 20.4], [2, 20.4]], [5.6, 4.6, 4.6]) }], [eye(9.5, 14.6), eye(14.5, 14.6)], [18.4, 6.4])]
])

const FACE_ORDER = [...FACES.keys()]
/** 内置角色的十张脸（id 就是角色 id）。和 src/main/roles/builtinRoles.ts 对不上时测试会红 */
export const ROLE_FACE_IDS: readonly string[] = FACE_ORDER.slice(0, FACE_ORDER.indexOf('dango'))
/** 给自建角色选的预设：团子打头。自建角色只能从这里选，不借内置角色的脸（取头像走 roleFaceOf.ts） */
export const ROLE_FACE_PRESETS: readonly string[] = FACE_ORDER.slice(FACE_ORDER.indexOf('dango'))

export function roleFaceShape(id?: string): RoleFaceShape {
  const key = id !== undefined && FACES.has(id) ? id : 'dango'
  return { id: key, ...(FACES.get(key) as Omit<RoleFaceShape, 'id'>) }
}

/** 这一帧两只眼睛的镂空：睁着是竖胶囊，眨眼是眼眶里靠下的一道横线；eyeDx（-1 / 0 / 1）让两只眼睛一起往一边看 */
export function faceEyeBoxes(shape: RoleFaceShape, frame: DangoFrame = {}): [FaceBox, FaceBox] {
  const [l, r] = shape.eyes
  const dx = (frame.eyeDx ?? 0) * shape.look
  // 横线比眼睛宽，但两道之间至少留 1 格，眼距近的脸不会连成一条
  const blinkWidth = Math.min(l.w * 1.6, r.cx - l.cx - 1)
  const box = (e: FaceEye): FaceBox => frame.closed
    ? { x: e.cx + dx - blinkWidth / 2, y: e.cy + BLINK_DROP - BLINK_HEIGHT / 2, w: blinkWidth, h: BLINK_HEIGHT, r: BLINK_HEIGHT / 2 }
    : { x: e.cx + dx - e.w / 2, y: e.cy - e.h / 2, w: e.w, h: e.h, r: e.w / 2 }
  return [box(l), box(r)]
}

export function faceLightBox(shape: RoleFaceShape): FaceBox {
  return { x: shape.light[0] - LIGHT_SIZE / 2, y: shape.light[1] - LIGHT_SIZE / 2, w: LIGHT_SIZE, h: LIGHT_SIZE, r: LIGHT_RADIUS }
}

/** 灯周围从脸上让出来的那一圈缝（比灯大一圈的圆角方块） */
export function faceLightGap(shape: RoleFaceShape): FaceBox {
  const b = faceLightBox(shape)
  return { x: b.x - LIGHT_GAP, y: b.y - LIGHT_GAP, w: b.w + LIGHT_GAP * 2, h: b.h + LIGHT_GAP * 2, r: b.r + LIGHT_GAP }
}
