// ---------- Claude Code 对话导航（读 ~/.claude/projects 的 transcript） ----------
// 用户发的一条消息（导航目录项）
export interface SessionTurn {
  uuid: string
  at: number // 时间戳（ms）
  preview: string // 消息文本预览
  imageCount?: number // 该消息附带的图片数（粘贴的截图等）
}

// 消息里附带的一张图片（transcript 中以 base64 内联）
export interface SessionImage {
  mediaType: string // 如 image/png
  data: string // base64
}

// 某条用户消息 + 当时 Claude 的回答（点击后展开）
export interface SessionExchange {
  userText: string
  assistantText: string
  at: number
  images?: SessionImage[]
}

/** 某个会话的「最后一轮问答」——灵动岛通知卡要的就是这个。
 *  和 SessionExchange 的区别：那个按 uuid 取指定一轮（对话导航用），
 *  这个不需要调用方先知道 uuid，直接给最新的一轮。 */
export interface SessionLast {
  /** 最终回答的 transcript 时间；用于拒绝上轮/下轮结果。 */
  answeredAt?: number
  found: boolean
  /** 用户这轮问的（已压成一行、截断） */
  ask: string
  /** 该轮最终回答（已压平空白、截断） */
  answer: string
  at: number
}

export interface SessionIndex {
  found: boolean // 是否找到该 cwd 的 Claude Code 会话
  sessionId?: string
  turns: SessionTurn[]
}
