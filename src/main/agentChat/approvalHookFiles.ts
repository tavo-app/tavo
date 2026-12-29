// 审批 hook 在用户项目里的落盘：往 <cwd>/.claude/settings.json 装 / 卸 / 查 PreToolUse hook。
// 2026-12-14 从 session.ts 搬出来（降熵 C2），函数体原样。
//
// 这里只管「读用户那份配置 → 让 hookInstall.ts 算出下一份 → 备份后写回」。两样东西由调用方给：
// - command：hook 那条命令行。它由 session.ts 的 hookCommand(nodeBin) 拼（脚本位置、node 位置都在那边定）
// - guard：写边界，产品里传 fsGuard 的 guardPath。**不能省、不能换成恒放行的**——这是用户自己的文件，
//   cwd 不在任何已注册项目 / 知识库内时必须跳过不写（图纸 03「fsGuard」一行）
// 本文件不引 session.ts（引了就是新的循环依赖，基线只减不增）。
import fs from 'node:fs'
import path from 'node:path'
import { planHookInstall, planHookUninstall, hookInstallStatusOf } from './hookInstall.ts'
import type { AgentApprovalHookStatus } from '../../shared/agentChat.ts'

/** 写边界的形状：放行时给出解析后的真实路径（读写都用它），不放行时给原因。与 fsGuard.guardPath 对得上。 */
export type HookWriteGuard = (target: string) => { ok: true; path: string } | { ok: false; error: string }

export function hookConfigPath(cwd: string): string {
  return path.join(cwd, '.claude', 'settings.json')
}

function readHookConfig(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return {} // 不存在 / 不是合法 JSON，都当空处理
  }
}

/** 写用户项目文件前先备份（2026-08-14 全分支评审 C1 ②：照抄 agentHook.ts 的 writeJson()
 *  做法）。tmp+rename 只保证不会写出半截文件，不保证内容本身没问题——万一
 *  planHookInstall/planHookUninstall 算出的下一份配置有错，用户还能从 .eas-backup 手动
 *  找回原文件。备份失败不阻断写入（和 agentHook.ts 的容错策略一致），但也别声张。 */
function writeHookConfig(target: string, data: unknown): { ok: boolean; reason?: string } {
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    if (fs.existsSync(target)) {
      try {
        fs.copyFileSync(target, target + '.eas-backup')
      } catch {
        /* 备份失败不阻断，但也别声张 */
      }
    }
    const tmp = target + '.eas-tmp'
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
    fs.renameSync(tmp, target)
    return { ok: true }
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e)
    console.error('[agentChat] hook 写入失败', e)
    return { ok: false, reason }
  }
}

/** 往 <cwd>/.claude/settings.json 装 PreToolUse hook。只有 adapter 自己声明
 *  `approvalHook === 'claude-pretooluse'` 才需要——目前只有 Claude；这是"用哪种审批机制"
 *  的声明，与 capabilities.approval("能不能弹审批卡片")是两件事，调用点（restartAndDeliver）
 *  不再用 `capabilities.approval.length > 0` 当开关（2026-08-14 全分支评审 I6 第 2 点）。
 *
 *  这是用户自己的文件（spec §九 第 2 条 + hookInstall.ts 文件头）：
 *  - 读不出来（不存在/损坏）当空对象处理——planHookInstall 自己能吞坏形状，不在这里判断
 *  - 写之前必须过 fsGuard 的 guardPath 边界；cwd 不在任何已注册项目/知识库内时跳过不写
 *  - changed:false 时不写——那个函数是幂等的，每次启动都写没有意义，还会在用户
 *    手改过的文件上留下不必要的 diff（brief 原话："那个函数是幂等的，每次启动重复写没意义"）
 *
 *  **返回值不是可有可无的诊断信息，调用方必须处理失败**（审查发现的 Important）：
 *  PreToolUse hook 装不上 ≠ 温和降级。Claude Code 的 hook 机制只有 exit code 2 才会
 *  阻塞工具调用，其它任何"跑不起来"都是 non-blocking——装不上 hook 就等于这个会话
 *  完全没有审批保护、工具照常执行，而且**没有任何用户可见的信号**（claudeEvents.ts
 *  把流里的 hook 事件全当噪音丢了，这条路唯一的痕迹曾经只有主进程的 console.error，
 *  用户看不到）。裁定：不能因为装不上就拒绝启动会话（用户在未注册目录里临时用是合理
 *  需求），但必须让用户看见"这次没有保护"——调用方要把这里的失败转成一条
 *  {k:'error', fatal:false} 事件推给渲染层。 */
export function installApprovalHookAt(cwd: string, command: string, guard: HookWriteGuard): { ok: boolean; reason?: string } {
  const target = hookConfigPath(cwd)
  const g = guard(target)
  if (!g.ok) {
    console.error('[agentChat] 跳过 hook 安装（不在允许写入的目录内）：', g.error)
    return { ok: false, reason: g.error }
  }
  const plan = planHookInstall(readHookConfig(g.path), command)
  if (!plan.changed) return { ok: true }
  return writeHookConfig(g.path, plan.next)
}

/** 卸载：只摘我们那条 marker 痕迹，用户自己的配置一个字不动（2026-08-14 全分支评审
 *  C1 ③：对齐 agentHook.ts 既有的 hook:uninstall 形状——这条 hook 比"提交即复盘"那条
 *  更侵入（PreToolUse 会阻塞，PostToolUse 不会），至少要能一键卸干净）。 */
export function uninstallApprovalHookAt(cwd: string, guard: HookWriteGuard): { ok: boolean; reason?: string } {
  const target = hookConfigPath(cwd)
  const g = guard(target)
  if (!g.ok) return { ok: false, reason: g.error }
  const plan = planHookUninstall(readHookConfig(g.path))
  if (!plan.changed) return { ok: true }
  return writeHookConfig(g.path, plan.next)
}

/** 查询某个项目现在有没有装这个 hook（供渲染层展示，对齐既有 hook:status 的形状——
 *  2026-08-14 全分支评审 C1 ③）。guard 不通过（cwd 不在任何已注册项目/知识库内）时
 *  如实报「没装」——install 本来也走同一道 guard，装不上去，报「没装」不算撒谎。 */
export function approvalHookStatusAt(cwd: string, command: string, guard: HookWriteGuard): AgentApprovalHookStatus {
  const configPath = hookConfigPath(cwd)
  const g = guard(configPath)
  if (!g.ok) return { installed: false, outdated: false, configPath }
  const status = hookInstallStatusOf(readHookConfig(g.path), command)
  return { ...status, configPath }
}
