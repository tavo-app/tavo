/** 有新版本可下载。数据来自发布脚本写的 latest.json */
export interface UpdateInfo {
  version: string
  /** 这一版的更新条目（来自 CHANGELOG.md，发布时写进 latest.json） */
  notes: string[]
  /** 适配本机平台/架构的下载直链；这个平台没出包时为 null */
  url: string | null
  published?: string
  /** 当前版本被清单判为不再受支持（低于 minSupported 或在 blocked 名单里）：界面要强提示 */
  required?: true
  requiredReason?: 'below-min' | 'blocked'
}

/** 版本作废（2026-10-22）：block = 全屏挡住（启动时发现）；notice = 可关提示（运行中发现，下次打开挡住） */
export interface RevokedState {
  mode: 'block' | 'notice'
  reason: 'below-min' | 'blocked'
  latest: string | null
  /** 作废原因，已按界面语言挑好；没写就没有 */
  message?: string
  /** 清单里有本机平台可下的包（latestAsset 已备好）；false 时界面只给「去官网下载」 */
  downloadable: boolean
}
