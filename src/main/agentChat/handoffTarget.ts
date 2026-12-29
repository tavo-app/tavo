// 换 agent（switchPane.ts）与交给另一段对话去做（dispatchPane.ts）共用：那家现在能不能起、对话记录文件叫什么。
import type { SwitchCli } from '../../shared/agentRuns.ts'
import { accountEnvFor } from '../accounts/service.ts'
import { checkAuth } from '../cliAuth/index.ts'
import { getAdapter } from './adapters/index.ts'
import { hostPaths } from './omp/host.ts'

export const handoffRecordName = (key: string): string => `conversation-${key}.md`

/** 要接手的那家现在能不能起：装了没、账号在不在、登了没 */
export async function targetProblem(target: string, account: string | null): Promise<'missing' | 'account' | 'login' | null> {
  const adapter = getAdapter(target)
  if (!adapter || !await adapter.detect(hostPaths()).catch(() => false)) return 'missing'
  if (!accountEnvFor(target, account ?? undefined).ok) return 'account'
  const check = (fresh: boolean): ReturnType<typeof checkAuth> => checkAuth(target as SwitchCli, { accountId: account ?? undefined, fresh })
  let auth = await check(false).catch(() => null)
  if (auth?.status && !auth.status.loggedIn) auth = await check(true).catch(() => null) // 「没登录」可能是 10 秒内的旧结果：在终端里刚登录完马上重发，不该再拦一次
  return auth?.status && !auth.status.loggedIn ? 'login' : null // 读不到登录状态不拦（同新对话），真没登录的话消息发不成、旧会话还在
}
