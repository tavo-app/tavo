// 窄轨的选中底板（工作栏连体页签任务 13）：开着哪一组，一块实心底板就垫在哪个钮底下，在两个钮之间上下滑。
//
// 做法和 ui/slideHighlight.ts 的悬停高亮块 `.slide-hl` 一样：一个不归 React 管的 `<i>`，由 useShelfRailMotion
// （shelfRailMotion.ts，它拿着窄轨的 ref、也知道开着哪一组）放进窄轨——ConversationShelf.tsx 一个字不动。
// 这里**只写「第几个钮」**两个自定义属性，位置在 conversationShelf.css 的 `.cs-rail-plate` 里用 calc 算：
// 窄轨与底板不量任何布局（03b「工作栏附属槽」④）。过渡全是 CSS（opacity / transform），不起 WAAPI。

/** 窄轨从上往下第几个钮：清单 0、网页 1、「更多」2、资产 3、插件 4、协作 5（快捷钮的顺序固定，协作只在有派发证据时出现、总在最后）。
 *  终端排在插件后面，也是 5：有终端钮的工作栏里协作被它往下挤一格，那一格不在这里算——
 *  根上带 `data-term`，conversationShelf.css 给「开着协作」的底板多挪一个钮高（这里仍然只认 view、一个尺寸都不读） */
const RAIL_SLOT: Readonly<Record<string, number>> = { plan: 0, web: 1, assets: 3, plugins: 4, crew: 5, term: 5 }

/** 开着的那一组是第几个钮；没有开着的组（或不认识的）→ null */
export function railPlateIndex(view: string | null): number | null {
  return view !== null && Object.hasOwn(RAIL_SLOT, view) ? RAIL_SLOT[view] : null
}

/** 底板这一次怎么变：没有 → 没有 = 'none'；出现 = 'appear'（位置直接到位，只淡入）；消失 = 'hide'；两个钮之间 = 'slide'；没变 = 'stay' */
export function railPlateMode(prev: number | null, next: number | null): 'none' | 'appear' | 'hide' | 'slide' | 'stay' {
  if (prev === null) return next === null ? 'none' : 'appear'
  if (next === null) return 'hide'
  return prev === next ? 'stay' : 'slide'
}

/**
 * 交给 syncRailPlate 的 prev：只有用户在窄轨上换组（点 / 键盘）才滑；自动换组（看板返回、插件提醒点名、恢复）
 * 两个钮之间换时当成「出现」（null）——去掉 data-slide、位置直接到位，data-on 本来就在所以不闪。
 * 收起与没变照实传：收起传 null 会变成 'none'、data-on 摘不掉；没变时留着 data-slide，重渲染不掐断正在滑的过渡。
 */
export function railPlateFrom(prev: number | null, next: number | null, byUser: boolean): number | null {
  return !byUser && prev !== null && next !== null && prev !== next ? null : prev
}

/** 把底板摆到第 next 个钮（null = 收起）。没有就建一个放在窄轨最前面。返回 next，调用方记着当下一次的 prev */
export function syncRailPlate(nav: HTMLElement, prev: number | null, next: number | null): number | null {
  if (railPlateMode(prev, next) === 'none') return null
  let plate = nav.querySelector<HTMLElement>('.cs-rail-plate')
  if (!plate) {
    plate = nav.ownerDocument.createElement('i')
    plate.className = 'cs-rail-plate'
    plate.setAttribute('aria-hidden', 'true')
    nav.insertBefore(plate, nav.firstChild)
  }
  // 先写位置和 data-slide，最后才 data-on：出现时位置要先到位，再淡入
  if (next !== null) {
    plate.style.setProperty('--cs-plate-i', String(next))
    // 「更多」下面那道分隔（.cs-squares-body 的 margin-top + padding-top）占两份 --sp-2，资产起的钮都在它下面
    plate.style.setProperty('--cs-plate-skip', next >= 2 ? '1' : '0')
  }
  plate.toggleAttribute('data-slide', prev !== null && next !== null)
  plate.toggleAttribute('data-on', next !== null)
  return next
}
