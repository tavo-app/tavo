import { createContext } from 'react'

/** 设置面板标题栏的内容由**当前这一步**决定（2026-11-06）：连接厂商 / 连接你的 AI 账号 / 选择模型。
 *
 *  以前标题固定是「设置 TAVO harness」，而正文里又有一行大标题 —— 用户看到两个标题，
 *  而且真正在做什么（连账号）反而不在最显眼的标题位上。现在由菜单把标题、帮助、返回
 *  一起交给设置面板，标题位只出现一个。 */
export interface LoginChrome {
  title: string
  /** 标题旁的「?」：解释性文字默认收起（对齐设置页的问号写法），不初次暴露 */
  help?: string
  back?: { label: string; run(): void }
}

/** `null` = 不在设置面板里（比如对话里的 popover），菜单保持自己的头部写法 */
export const LoginChromeContext = createContext<{ set(next: LoginChrome | null): void } | null>(null)
