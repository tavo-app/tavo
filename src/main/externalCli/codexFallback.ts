// 随包 Codex 的回退：用户自己装的那份跑不起来时，这一次启动改用随包的。
//
// 背景：随包目录默认排在 PATH 最后，用户自己装的优先（见 codexBundle.ts / probeEnv.ts）。
// 但「优先」只认「PATH 上排第一的那份」——它要是坏了（二进制被删了一半、权限不对、架构不符、
// 升级到一半），表现就是 Codex 整个不可用，而不是悄悄退回随包版。这里补上那一步：
// 启动后探一次 `codex --version`，跑不起来才把随包目录提到用户目录之前（托管更新的版本仍排最前）。
//
// 纯逻辑，探测与提升 / 退回都由调用方注入，单测用假的。
export type CodexProbe = () => Promise<string | undefined>
export type FallbackOutcome = 'no-bundle' | 'user-ok' | 'promoted' | 'both-broken'

export async function ensureWorkingCodex(d: {
  /** 随包目录；空 = 这次没带（开发版没跑 codex:fetch），什么都不做 */
  bundled: string[]
  /** 返回版本号；undefined = 跑不起来（没找到 / 退出码非零 / 超时 / 权限错误） */
  probe: CodexProbe
  promote: () => void
  demote: () => void
  /** 第一次失败后等一会儿再探一次：磁盘刚唤醒、杀毒软件扫描这类瞬时失败不该让用户的版本被换掉 */
  retryDelayMs?: number
  sleep?: (ms: number) => Promise<void>
}): Promise<FallbackOutcome> {
  if (!d.bundled.length) return 'no-bundle'
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  let v = await d.probe()
  if (!v) {
    await sleep(d.retryDelayMs ?? 1500)
    v = await d.probe()
  }
  if (v) return 'user-ok'
  d.promote()
  if (await d.probe()) return 'promoted'
  // 随包的也不行：别把一个同样坏的提到前面，恢复原顺序
  d.demote()
  return 'both-broken'
}
