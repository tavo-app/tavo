// 「对话字号」：小 / 中 / 大三套字号体系，只作用于 AI 对话模块里的**文字**
// （输入区、按钮、图标的尺寸不整体放大）。纯函数、零 import —— 能进 node --test。
// 落到 CSS 的方式见 renderer/src/chatSizeDom.ts 与 docs/architecture/03b「对话字号」。
//
// 「三套体系」怎么来的：对话 CSS 里每一处字号都写成 `calc(Npx * var(--ac-fs))`，N 是「中」档的值
// （回复正文 15、代码 12.5、工具行 12、辅助小字 10~11.5……一整套相对关系）；三档只是把整套一起乘上倍率，
// 所以每档里正文 / 代码 / 标题 / 小字的相对关系不变，不会出现「正文大了、小字还是一样小」。
// 段落、列表、标题的行间留白也跟着倍率（版面间距——消息之间的距离、控件尺寸——不跟）。
//
// 为什么不是「按分辨率让大小一致」：Chromium 已经把 DPI 差异抹平成 CSS 像素，剩下的差异是显示器的
// 物理尺寸和观看距离，应用拿不到（同样 2560 宽，可能是 27 寸，也可能是 13 寸）。所以做成「用户自己选 +
// 没选过时按显示器宽度给个起点」。
//
// 为什么只放大字、不整体 zoom：整体放大会把输入框、底部选择条一起放大，把消息区挤没。
// 实测默认 768×547 的节点里，消息区本来只有 241px，zoom 1.15 变 200px、1.3 变 158px（2026-10-08）。

export const CHAT_TIERS = ['small', 'medium', 'large'] as const
export type ChatTier = (typeof CHAT_TIERS)[number]

/** 三套体系相对「中」的倍率。**「中」必须恰好是 1**：CSS 里所有写的 Npx 都是按「中」定的。 */
export const CHAT_SCALE: Readonly<Record<ChatTier, number>> = { small: 0.9, medium: 1, large: 1.2 }

/** 读不到显示器宽度时的兜底档 */
export const DEFAULT_CHAT_TIER: ChatTier = 'medium'

/**
 * 没手动选过时，显示器的 CSS 像素宽度达到它就默认「大」。
 * 看**显示器**不看窗口：把窗口拖窄一半，物理上字还是那么小，不该跟着缩回去；
 * 也免得拖窗口时字号在阈值上来回跳。
 * 1.2 倍的依据：27 寸 2560×1440（约 109 PPI、坐得比笔记本远）要比 14 寸笔记本（约 124 PPI）大约 +14%~+30% 才一样好读。
 */
export const AUTO_WIDE_DISPLAY_PX = 2400

export function isChatTier(v: unknown): v is ChatTier {
  return typeof v === 'string' && (CHAT_TIERS as readonly string[]).includes(v)
}

/** 没手动选过时的默认档：宽屏「大」，其余「中」；读不到宽度按「中」，不猜。 */
export function autoChatTier(displayWidth: number): ChatTier {
  return Number.isFinite(displayWidth) && displayWidth >= AUTO_WIDE_DISPLAY_PX ? 'large' : DEFAULT_CHAT_TIER
}

/** 存下来的选择（null / undefined = 没手动选过）→ 实际生效的档。手动选过的永远以手动为准。 */
export function resolveChatTier(saved: ChatTier | null | undefined, displayWidth: number): ChatTier {
  return saved && isChatTier(saved) ? saved : autoChatTier(displayWidth)
}

/** 直接给 CSS 用的倍率。恒为有限正数：它写进 `--ac-fs`，NaN 会让所有 calc() 字号一起失效。 */
export function chatScaleFor(saved: ChatTier | null | undefined, displayWidth: number): number {
  return CHAT_SCALE[resolveChatTier(saved, displayWidth)]
}
