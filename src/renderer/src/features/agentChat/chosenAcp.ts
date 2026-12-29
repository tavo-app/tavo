// 「哪些 ACP agent 是用户在电脑前亲手选过的」。
//
// 新接进来的 ACP agent 只出现在名单里，**要他亲手选中一次才参与「取第一个可用」这类默认挑选**——
// 否则装了一家新 CLI 就会悄悄成为新会话 / 兜底 / 手机起会话的落点。
// 存 localStorage（每台机器各自一份，理由同 pickCli 的 lastCli）。纯函数 `excludeUnchosenAcp`
// 让「取第一个可用」的两处（pickDefaultCli——pickNewPaneCli 也经它 / refreshClis 兜底）共用一条规则
// （原来的第三处是设置提醒的「改用 X」，2026-12-09 随黄色设置卡删掉）。
const CHOSEN_ACP_KEY = 'eas.agentChat.chosenAcp'

export function chosenAcpAgents(): readonly string[] {
  try {
    const raw = localStorage.getItem(CHOSEN_ACP_KEY)
    const v: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    // 存储被禁 / 内容坏了：当作一家都没选过（最保守）
    return []
  }
}

/** 只在电脑前亲手选中某家 ACP agent 时记；手机 / 助理 / 团队 / 定时起的不记。 */
export function markAcpChosen(id: string): void {
  try {
    const cur = chosenAcpAgents()
    if (cur.includes(id)) return
    localStorage.setItem(CHOSEN_ACP_KEY, JSON.stringify([...cur, id]))
  } catch {
    // 记不住只是下次仍不参与默认挑选，不是错误
  }
}

/** 剔掉带 `acp` 且不在 chosen 里的条目；没有 acp 条目时原样返回（开关关 = 今天）。 */
export function excludeUnchosenAcp<T extends { id: string; acp?: unknown }>(clis: readonly T[], chosen: readonly string[]): T[] {
  return clis.filter((c) => !c.acp || chosen.includes(c.id))
}
