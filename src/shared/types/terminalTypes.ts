export interface PtyCreateOptions {
  /** Optional renderer correlation key; main still validates window ownership. */
  startupRequestId?: string
  cwd?: string
  /** cwd 不存在时默认报 EAS_CWD_MISSING；传 'home' 才回落主目录（用户在确认框里点了「仍在主目录打开」） */
  cwdFallback?: 'home'
  cols?: number
  rows?: number
  /** 要注入这个终端的密钥的**变量名**列表。
   *  只传名字：值由主进程自己解密后拼进 env，从不回传渲染层
   *  （和 EAS_TERM_TOKEN 走的是同一条路）。 */
  secretNames?: string[]
}

// 终端链接：把终端输出里的候选路径解析成绝对路径并确认其存在。
// null 表示该候选不是真实存在的文件/目录（不应渲染为可点击链接）。
export interface PathProbe {
  absPath: string
  isDir: boolean
}

/** 终端输入框右键插入的待办清单里的一条。
 *  打钩完全是用户自己点——不解析终端输出、不代 agent 判断「做完了没」，
 *  这里只记录人自己的判断，不关心 agent 实际说了什么。 */
export interface TodoItem {
  id: string
  text: string
  done: boolean
}
