// 画布存档在盘上是什么样（首启 C 期任务 10；计划评审 B2）。零 electron、只读，单测直接跑（canvasState.test.ts）。
//
// `canvas:load` 把「文件不存在」和「JSON 解析失败」都回 null（契约不变，渲染层当空画布）——
// 可首启落地要分得清：坏档当成「没有存档」去落一个 Frame 再显式存盘，frames 0 → 1 不触发
// shouldBackup，坏档被直接覆盖、连 .bak 都不留。所以另给一个只读的 `canvas:state`：
//   · missing：文件不存在（ENOENT）
//   · corrupt：读得到但不是一个 JSON 对象（半截、空文件、null、数组、标量），**或者因为别的原因读不出来**
//     （EACCES / EISDIR …）—— 读不出来不等于没有，宁可当坏档不落地，也不冒覆盖的险
//   · ok：其余
import type { CanvasDiskState } from '../../shared/firstRunFlow.ts'
export type { CanvasDiskState }

export function canvasDiskStateOf(file: string, fs: { readFileSync: (p: string, enc: 'utf8') => string }): CanvasDiskState {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (e) {
    return (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? 'missing' : 'corrupt'
  }
  try {
    const j: unknown = JSON.parse(text)
    return j !== null && typeof j === 'object' && !Array.isArray(j) ? 'ok' : 'corrupt'
  } catch {
    return 'corrupt'
  }
}
