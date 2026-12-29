// 无人值守的权限档 → 角色能力边界（RoleBounds）。**由主进程决定，渲染层只照抄**——开会话的是渲染层，
// 但权限不能让它自己选（不然任何一个被攻破的页面都能给定时会话开全权限）。
//
// 复用现成的 caps → 三家 CLI 各自硬开关的绑定（shared/roleBinding.ts 的 bindRole），不新造权限系统：
//   observe（默认）：write:false + shell:false → Claude --disallowedTools 去掉写 / Bash，
//                    Codex --sandbox read-only，omp --tools 去掉写和 bash。结果由 app 落盘到 result.md，所以只读也有产出。
//   taskdir：不加 write/shell 限制（会话 cwd 就是任务目录）；Claude 上 Bash 不受路径约束，属于**降级**——
//            确认卡要如实写，不夸大。omp 的 taskdir P1 不开放（没有路径级沙箱，见方案）。
// 两档共同的：不许生图（红线；2026-12-11 起笔纵整个不接，shared/roleBinding.ts 的 allowsBizone，下面的 *generate* 是第二道）；不许调这些工具——schedule_*（防任务自己改自己）、team_spawn（无人值守不派人）、
//   request_secret（会弹窗，没人点）、付费生成类（笔纵 generate*，P2 才允许按任务单独勾选）、
//   wiki_write（知识库写在主进程落盘，CLI 的写开关管不到；taskdir 档也只许改任务文件夹，不许改库。
//   工具清单这层摘掉之外，mcpBridge 对定时会话的 wiki_write 另有一道主进程拒绝，Codex 上通配降级时靠那道）。
// network:false 时 Claude 摘掉 WebFetch / WebSearch（硬）；Codex / omp 的联网开关还没实测，P1 不承诺（降级）。

import type { RoleBounds } from '../../shared/roleBinding.ts'
import type { ScheduleTask } from '../../shared/schedule.ts'
import { isBuiltinAgentId } from '../../shared/agentIds.ts'

export const DENY_TOOLS: readonly string[] = ['schedule_*', 'team_spawn', 'request_secret', '*generate*', 'wiki_write']

export function boundsFor(perm: ScheduleTask['perm'], network: boolean): RoleBounds {
  const caps: NonNullable<RoleBounds['caps']> = {
    imageGen: false,
    mcp: { denyTools: [...DENY_TOOLS] },
    ...(perm === 'observe' ? { write: false as const, shell: false as const } : {})
  }
  return {
    caps,
    ...(network ? {} : { raw: { claude: { deny: ['WebFetch', 'WebSearch'] } } })
  }
}

/** 这个 CLI 能不能开这个权限档（P1）。omp 的 taskdir 降级太多，不开放；返回原因给确认卡。
 *  不是内置三家的（声明表里的 ACP agent、谁都不认识的）哪一档都不开放（P2b 任务 9：定时任务只认无人值守名单），
 *  参数收 `string`：调用方传的是校验过的任务，但这道闸不靠上游校验 */
export function permAllowed(cli: ScheduleTask['cli'] | string, perm: ScheduleTask['perm']): { ok: true } | { ok: false; reason: string } {
  if (!isBuiltinAgentId(cli)) return { ok: false, reason: `cli「${cli}」这家第一版不能跑定时任务` } // i18n-allow: 回给 AI 的工具结果
  if (perm === 'taskdir' && cli === 'omp') return { ok: false, reason: 'omp 没有路径级沙箱，「只改任务文件夹」暂不开放' } // i18n-allow: 内部原因，界面另有词典
  return { ok: true }
}
