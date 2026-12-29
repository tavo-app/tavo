// 标题栏中间的「空间 › 项目名」要给右侧按钮区让位（spaces.css 的 `--tb-actions-w`）。
//
// 原来是写死的预留宽（240px，注释写「实测 ≤169，余量给提醒 / 头像 / 更新徽标」）。2026-10-22 加了「更多」「助理」两个按钮后
// 按钮区中文 249px、英文 288px，超出预留：分屏 + 长项目名时英文压住标题 36px（verify-assistant-layout 抓到）。
// 写死的数每加一个按钮、每多一种语言就会再过期一次，所以改成**量实际宽度**：按钮区尺寸一变（语言、角标、提醒、更新徽标出现消失）
// 就把真实宽度写回 `--tb-actions-w`。CSS 里的值只是第一帧的兜底。
import { useLayoutEffect } from 'react'

export function useTitlebarReserve(): void {
  useLayoutEffect(() => {
    const bar = document.querySelector<HTMLElement>('.titlebar')
    const actions = bar?.querySelector<HTMLElement>('.titlebar-actions')
    if (!bar || !actions) return
    const apply = (): void => {
      const w = Math.ceil(actions.getBoundingClientRect().width)
      if (w > 0) bar.style.setProperty('--tb-actions-w', `${w}px`)
    }
    apply()
    const ro = new ResizeObserver(apply)
    ro.observe(actions)
    return () => {
      ro.disconnect()
      bar.style.removeProperty('--tb-actions-w')
    }
  }, [])
}
