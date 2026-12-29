// 设置页开着时按 Esc 关掉它（2026-12-10 从 SettingsPanel 里拆出来：真浏览器的测试要把它和登录弹窗摆在一起按，acpAssistantRows.browser.test.mjs）。
//
// **新 agent 的登录弹窗开着时让给它**：设置页先开、监听先登记，窗口捕获阶段先轮到这里；不让的话 Esc 把整个设置页关了，弹窗跟着卸载，
// 正在里面登录的终端就被杀了（它自己的约定是终端里的 Esc 归终端，AcpSetupPanel.tsx 文件头）。只认这一个弹窗，别的弹窗照旧。
import { useEffect, useRef } from 'react'

import { isImeComposing } from '../../ui/imeEnter.ts'

export function useSettingsEsc(open: boolean, close: () => void): void {
  const closeRef = useRef(close)
  useEffect(() => { closeRef.current = close })
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      // 组字时的 Esc 是「取消这段拼音」，不是「关设置页」（窗口级捕获先于输入框执行）
      if (e.key !== 'Escape' || isImeComposing(e)) return
      if (document.querySelector('[data-esc-claim] [data-acp-setup]')) return
      e.preventDefault()
      closeRef.current()
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [open])
}
