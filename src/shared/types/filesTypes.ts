export interface DirEntry {
  name: string
  path: string
  isDir: boolean
  isHidden: boolean
}

/** 「最近产生的文件」条目：给画布插入菜单按时间倒序用 */
export interface RecentFile {
  name: string
  path: string
  /** 相对项目根的路径（菜单里显示它，好区分同名文件） */
  rel: string
  /** 创建时间；取不到 birthtime 的文件系统退回修改时间 */
  time: number
}

export interface TextFileResult {
  ok: boolean
  content: string
  truncated: boolean
  binary: boolean
  size: number
  error?: string
}

export interface ImageFileResult {
  ok: boolean
  dataUrl: string
  size: number
  error?: string
}

export interface OpResult {
  ok: boolean
  path?: string
  error?: string
}
