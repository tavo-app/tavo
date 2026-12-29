// 给「会被 store 引用、又要在运行时取 store」的模块用的取用口（2026-12-06，降熵第一波第 5 步）。
//
// 例：store/spacesSlice.ts 要调 features/plugins/panelBusyConfirm.ts 的 switchSpaceConfirmed，
// 而 panelBusyConfirm 要读 store 的状态。它若直接 import '../../store'，就成了 store/index → spacesSlice → panelBusyConfirm → store/index 的运行时环
// （加载顺序一变就可能在 store 建好之前取到 undefined，scripts/lib/importBoundaries.test.mjs 会拦新环）。
// 这里零依赖：store/index.ts 建好 store 后立刻 bindLiveStore(useStore)；用的一方从这里取，只在函数运行时取、别在模块顶层取。
// 只给确实被 store 反向引用的模块用；普通 feature 照旧直接 import { useStore } from '../../store'。
import type { AppState } from './types'

type Live = { getState(): AppState }

let bound: Live | null = null

/** store/index.ts 建好 store 后调用一次。 */
export function bindLiveStore(store: Live): void {
  bound = store
}

/** 与 useStore 同形的只读取用口：getState() 拿当前状态。store 还没建好就取用是调用顺序写错了，直接抛。 */
export const liveStore: Live = {
  getState: () => {
    if (!bound) throw new Error('liveStore：store 还没建好就被取用（只能在函数运行时取，别在模块顶层取）')
    return bound.getState()
  }
}
