// 列表切换的滑动高亮：判定部分（纯函数，node --test 直接跑）。DOM 部分在 slideHighlight.ts，规格见 15a「列表滑动高亮」。

/** 最近一次操作是鼠标还是键盘。高亮只跟最近一次的那个走：两边各亮各的会同时亮两行 */
export interface InputState { source: 'pointer' | 'key'; x: number; y: number }
export const INITIAL_INPUT: InputState = { source: 'pointer', x: NaN, y: NaN }
export type InputEvent = { k: 'move' | 'down'; x: number; y: number } | { k: 'wheel' } | { k: 'key' }

/** **坐标没变的移动不算**：键盘翻页时列表一滚，浏览器会给停着不动的鼠标补发一次移到新行上的事件，
 *  认了它，高亮就被抢回去（@ 列表翻不到底的那条 bug，2026-11-25）。滚轮是用户在用鼠标滚，算 */
export function nextInput(s: InputState, e: InputEvent): InputState {
  switch (e.k) {
    case 'key': return s.source === 'key' ? s : { ...s, source: 'key' }
    case 'wheel': return s.source === 'pointer' ? s : { ...s, source: 'pointer' }
    case 'down': return { source: 'pointer', x: e.x, y: e.y }
    case 'move': return e.x === s.x && e.y === s.y ? s : { source: 'pointer', x: e.x, y: e.y }
  }
}

/** 按住方向键连翻时滑块追不上，间隔小于这个就直接到位 */
export const QUICK_KEY_MS = 90
/** 键盘一步跨过这么多行（首尾绕回）：滑过去是一道残影，列表补位移还会让选中行有一阵不在视野里，直接到位 */
export const FAR_ROWS = 8
/** 滚轮滚动时行从鼠标底下经过：高亮要钉在鼠标底下，滑过去会一直追在后面 */
export const WHEEL_MS = 120

/** slide = 从上一行滑过来；snap = 直接到位（第一次进来没有「上一行」，从别处飞进来像故障） */
export function slideMode(i: { first: boolean; source: 'pointer' | 'key'; sinceKeyMs: number; sinceWheelMs?: number; rows?: number }): 'slide' | 'snap' {
  if (i.first) return 'snap'
  if (i.source === 'key') return i.sinceKeyMs < QUICK_KEY_MS || (i.rows ?? 0) > FAR_ROWS ? 'snap' : 'slide'
  return (i.sinceWheelMs ?? Infinity) < WHEEL_MS ? 'snap' : 'slide'
}

/** 让 [top, top+height] 在视口里看得见，最少滚多少：返回新的 scrollTop */
export function scrollNearest(i: { top: number; height: number; scrollTop: number; view: number }): number {
  if (i.top < i.scrollTop) return i.top
  if (i.top + i.height > i.scrollTop + i.view) return i.top + i.height - i.view
  return i.scrollTop
}

/** 哪些列表用滑动高亮。row = 行；list = 包住这些行的容器（滚动的那一层优先），滑块插在它里面。
 *  hold：有这个类的行，鼠标移出列表后高亮留着（子菜单开着的父行）。
 *  行的高亮色写在样式里：`--slide-bg`（默认 --lift-2），字色用 `[data-hl]` 选择器。**新增一种弹出菜单就在这里加一行，别再写 `:hover { background }`**
 *  （@ 列表不在这里：它的高亮行由组件自己的下标决定，直接调 slideTo） */
export const SLIDE_LISTS: readonly { row: string; list: string; hold?: string }[] = [
  { row: '.pbot-row', list: '.pbot-stack' },
  // 第一批：@ 列表左侧分类
  { row: '.ac-mentions-body > nav > button', list: 'nav' },
  // 第二批：共用菜单
  { row: '.cctx-item', list: '.cctx-list, .canvas-ctxmenu', hold: 'is-subopen' },
  { row: '.cctx-space', list: '.cctx-spaces' },
  { row: '.context-menu button', list: '.context-menu' },
  { row: '.glass-menu-item', list: '.glass-menu' },
  // 第三批：各处手写的小菜单
  { row: '.cs-rail button', list: '.cs-rail' },
  { row: '.cs-plugin-row', list: '.cs-row-group' },
  { row: '.cs-code-row', list: '.cs-code-rows' },
  { row: '.cs-person-row', list: '.cs-dispatch' },
  { row: '.cs-crew-file', list: '.cs-role-summary' },
  { row: '.cpk-row', list: '.cpk-list' },
  { row: '.ac-plus-menu button', list: '.ac-plus-menu' },
  { row: '.ac-where-item', list: '.ac-where-menu' },
  { row: '.omp-menu-model, .omp-menu-provider-row', list: '.omp-menu-scroll, .omp-menu-rail' },
  { row: '.mode-menu-item, .acct-menu-who', list: '.mode-menu' },
  { row: '.sp-list .sp-row', list: '.sp-list' },
  { row: '.sp-pop > .sp-row', list: '.sp-pop' },
  { row: '.ts-menu-item', list: '.ts-menu' },
  { row: '.team-comp-pick .sp-row', list: '.team-comp-pick' },
  { row: '.ab-menu-item', list: '.ab-menu' },
  { row: '.cfs-item', list: '.cframe-statuspop' },
  { row: '.gctx-item', list: '.gantt-ctxmenu, .gp-list' },
  { row: '.gp-opt', list: '.gp-col-list' },
  { row: '.sch-menu button', list: '.sch-menu' },
  { row: '.pm-more-menu button', list: '.pm-more-menu' },
  { row: '.sec-add-menu button', list: '.sec-add-menu' },
  { row: '.tk-pick-row', list: '.tk-pick' },
  { row: '.wf-saved-item', list: '.wf-saved-list' },
  { row: '.tk-due-opt', list: '.tk-due-list' },
  { row: '.qb-omp-row', list: '.qb-omp-list' },
  { row: '.ac-out-row', list: '.ac-outputs-list' },
  { row: 'button.ac-sum-item', list: '.ac-sum-list' },
  { row: '.ac-history-list > button', list: '.ac-history-list' },
  { row: '.sp-rowmenu button', list: '.sp-rowmenu' },
  { row: '.dsp-prompt-menu button', list: '.dsp-prompt-menu' }
]

/** 瞬移：先把这些元素的行内 transition 关掉，做完 run 再还原成**原来的值**（2026-11-28 发版前修复）。
 *  不能直接写 ''：行上组件自己写的行内 transition 会被一起清掉。run 抛错也还原 */
export function withoutTransition(els: readonly { style: { transition: string } }[], run: () => void): void {
  const prev = els.map((el) => el.style.transition)
  for (const el of els) el.style.transition = 'none'
  try {
    run()
  } finally {
    els.forEach((el, i) => { el.style.transition = prev[i] })
  }
}
