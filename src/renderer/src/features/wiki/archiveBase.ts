// 归档「批准在哪个库」与「执行到哪个库」必须是同一个（终审 M3）：用户在审批面板上看到的是库名 + 文件名，
// 批的是「把这些文件搬进这个库的素材目录」；exec 换了库，等于搬进了他没看过的地方。
// 按会话分开记（同一时刻可能有几个对话各自在归档）。零 React / 零 window，node --test 直接测。

export type ArchiveBaseCheck = { ok: true } | { ok: false; planned: string }

export function createArchiveBaseLedger() {
  const approved = new Map<string, string>()
  return {
    /** 用户批准了这个会话在 base 库的归档计划 */
    approve(sessionKey: string, base: string): void {
      approved.set(sessionKey, base)
    },
    /** exec 解析出的库名与最近一次批准的是否一致；这个会话没批过任何计划 → 放行（老流程 / 手动搬） */
    check(sessionKey: string, base: string): ArchiveBaseCheck {
      const planned = approved.get(sessionKey)
      return planned === undefined || planned === base ? { ok: true } : { ok: false, planned }
    }
  }
}
