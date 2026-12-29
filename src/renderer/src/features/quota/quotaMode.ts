// 额度的显示形式（设置 › 外观 › 额度显示，2026-10-11）。纯函数、零 import，node --test 直接跑。
//
// 三种形式，默认「图标环」：
//   · ring     图标 + 进度环，不带数字 —— 常驻只占一颗小图标的地方，悬停看详情
//   · ringNum  图标 + 进度环 + 图标下的百分比（2026-10-08 那版的样子）
//   · text     只有文字：`Codex 27% 18%`，不画图标 —— 给「图标会分散注意力」的人
//
// 悬停给详情、点击固定这套披露三种形式完全一致，改的只是常驻那一层长什么样。
// 取数、去重、告警判定（isHot）一行没动。

export const QUOTA_MODES = ['ring', 'ringNum', 'text'] as const
export type QuotaMode = (typeof QUOTA_MODES)[number]

export const DEFAULT_QUOTA_MODE: QuotaMode = 'ring'

/** localStorage 的键。「这台机器上我想怎么看额度」是个人偏好，不进主进程 prefs
 *  （同 `eas.quotaBar.on` 与 `eas-chat-size` 的做法）。 */
export const QUOTA_MODE_KEY = 'eas.quotaBar.mode'

/** 把存下来的值读成形式。**认不出的一律回落到默认，不抛** —— 老用户没存过、隐私模式读不了、
 *  手改成了奇怪的值，都不该让额度条整个消失。 */
export function parseQuotaMode(raw: unknown): QuotaMode {
  return typeof raw === 'string' && (QUOTA_MODES as readonly string[]).includes(raw) ? (raw as QuotaMode) : DEFAULT_QUOTA_MODE
}

/** 这种形式要不要画品牌图标和进度环 */
export const showsIcon = (mode: QuotaMode): boolean => mode !== 'text'

/** 这种形式要不要在图标下面画百分比 */
export const showsNumber = (mode: QuotaMode): boolean => mode === 'ringNum'
