import { createContext } from 'react'

/** 登录面板把「当前供应商」徽标 portal 到设置面板右上角的这个槽里（2026-11-06）。
 *
 *  为什么不在登录面板内部留一行：那一行只放一个 logo 和一个「更换」，占掉整条正文宽度，
 *  而它表达的信息（我在连谁）比正文低一档。挪到标题栏右侧后，正文整块让给链路本身。
 *  没有槽（面板被别处置入 / 单独渲染）时徽标就不画，功能不受影响。 */
export const LoginBadgeSlotContext = createContext<HTMLElement | null>(null)
