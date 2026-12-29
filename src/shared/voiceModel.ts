// 语音识别模型的下载状态（2026-12-21）：主进程一份，广播给所有窗口；右下角通知卡 VoiceModelNotice 照它画。
export type VoiceModelError = 'network' | 'timeout' | 'http' | 'checksum' | 'disk'
export interface VoiceModelState {
  /** missing 没下 / downloading 下载中 / ready 齐了 / failed 上次没下成 */
  phase: 'missing' | 'downloading' | 'ready' | 'failed'
  /** 这一次要下的总量与已收（已经下好的文件不算进来） */
  received: number
  total: number
  error?: VoiceModelError
  /** error === 'http' 时的状态码 */
  status?: number
  /** ready 是不是这次运行里刚下完的（true 才出「可以用了」那张卡） */
  fresh?: boolean
}
