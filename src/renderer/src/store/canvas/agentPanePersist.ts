// agent 节点的 pane 在画布 JSON 里「写出去什么 / 读回来怎么校」。
//
// 从 persist.ts 里单独拎出来有两个原因：
// 1. 写和读是同一件事的两面，放一个文件里才不会「加了写、忘了读」；
// 2. persist.ts 往下 import 了整条 store 链（shared → gantt → …），node --test 加载不了，
//    于是这块逻辑一直没有单测 —— pluginId 掉盘（D1）就是在这种「没人测得到」的地方藏了很久。
//    这个文件只 import 类型，测试可以直接跑。
//    （P2 新增的两个运行时 import —— shared/pluginIds.ts 的 pluginIdsOf、dockState.ts 的 sanitizeDock —— 都是零依赖纯函数，
//    dockState.ts 对 layout.ts 同样只 import type，所以这个文件依旧能被 node --test 直接加载；以后别往这两处加会带进 store 的依赖。）
import type { PaneState } from '../../layout'
import { pluginIdsOf } from '../../../../shared/pluginIds.ts'
import { ACCOUNT_ID_RE, DEFAULT_ACCOUNT_ID } from '../../../../shared/accounts.ts'
import { sanitizeDock } from '../../features/agentChat/dockState.ts'

export type AgentPane = Extract<PaneState, { kind: 'agent' }>

/** 写盘白名单。**显式列字段，不是展开** —— 下面没出现的字段是故意不存的：
 *
 *  · sessionId（ac-N，Eas-Term 内部会话号）不存：主进程一退就无效，存下来只会让重开后的界面
 *    以为有个活会话，send / stop 都打到不存在的 id 上。
 *  · initialMessage / draft 不存：一次性的首条消息，存了会在每次重启时重发 / 覆盖用户改过的输入框。
 *  · resumeId（CLI 自己的会话 id）、resumeCli（签发者）、cli、roleId、worktree 要存，理由见 persist.ts 里
 *    serializeCanvas 的原注释。
 *  · **pluginId 要存**（2026-10-08，导演台 D1）：它是「这个对话绑着哪个插件」的**持续绑定**，
 *    不是一次性传参。AgentChatView 顶栏的绑定徽标读它，每次起会话也拿它去合并插件的 MCP。
 *    不存的话，重启后节点上仍摆着历史、模型也还接着聊（resumeId 在），但插件的工具已经没了，
 *    而且界面上没有任何提示。
 *  · P2 起存 pluginIds（双写 pluginId = 第一个，旧版本降级至少带第一个）与 dock（侧面板界面状态，按对话记住，D4）。
 *  · **scenarioPackId 要存**（2026-11-13，场景包应用到会话 终审 Important#1）：跟 pluginId 同一个理由——
 *    这是「这次对话限定了哪个技能范围」的**持续绑定**，不是一次性传参。不存的话，App 真退出
 *    重启之后（不是进程内的 restart——那条路靠 sessionState.effectiveOpts 带走，这里说的是
 *    canvas.json 落盘/读回那条路）重建出的 pane 没有这个字段，用户发下一条消息时 session.ts
 *    会按「没选包」重新算隐藏名单，AI 悄悄拿回全部技能，界面上没有任何提示——和当年 pluginId
 *    漏存盘（D1）是同一类事故。
 */
export function persistAgentPane(pane: AgentPane): AgentPane {
  // 经 pluginIdsOf 读（pluginIds 数组为准，没有才回落旧 pluginId）：万一哪条路径只写了旧字段没走 store 的镜像，
  // 写盘时也不丢——「重启后插件悄悄没了」就是这么来的，白名单这一层不能比 store 更挑剔
  const pluginIds = pluginIdsOf(pane)
  return {
    kind: 'agent',
    cwd: pane.cwd,
    ...((pane.manualRoleChoice || pane.restoredPersonalRole) && !pane.owner && !pane.role && !pane.initialMessage && !pane.teamAssign && !pane.scheduleRunId && !pane.historyKey ? {manualRoleChoice:true as const} : {}),
    resumeId: pane.resumeId,
    // 签发者要一起存 —— 只存 resumeId 不存签发者，重启后又得回去猜（事故的根）
    resumeCli: pane.resumeCli,
    cli: pane.cli,
    roleId: pane.roleId,
    // 账号 id 要存：重启后续聊必须还是原账号（会话文件在账号目录里）；不存 = 悄悄退回默认账号
    ...(pane.accountId ? { accountId: pane.accountId } : {}),
    worktree: pane.worktree,
    ...(pluginIds.length ? { pluginIds, pluginId: pluginIds[0] } : {}),
    ...(pane.dock ? { dock: pane.dock } : {}),
    // 场景包范围限定要存（见上方注释）：有才写，照抄 accountId 的「有才写」写法
    ...(pane.scenarioPackId ? { scenarioPackId: pane.scenarioPackId } : {})
  }
}

/** 读回来的校验。磁盘上的 JSON 可能被手改、半截写入、跨版本 —— 不合格的字段当没有。 */
export function sanitizeAgentPane(pane: AgentPane): AgentPane {
  // worktree 是 agent pane 上唯一「带结构」的持久字段：半个对象（只有 branch
  // 没有 relPath）会被下游直接拼进 cwd，变成把会话起在一个不存在的目录里。
  // 不合格就当没有 —— 退回主工作区，比起在错的地方安全。
  const wt = pane.worktree as { relPath?: unknown; branch?: unknown } | undefined
  return {
    ...pane,
    manualRoleChoice: undefined,
    restoredPersonalRole: pane.manualRoleChoice === true && !pane.owner && !pane.role && !pane.initialMessage && !pane.teamAssign && !pane.scheduleRunId && !pane.historyKey ? true : undefined,
    worktree:
      wt && typeof wt.relPath === 'string' && typeof wt.branch === 'string'
        ? { relPath: wt.relPath, branch: wt.branch }
        : undefined,
    // pluginIds 会被原样送进 `agentChat:start`，主进程拿它去查插件清单：
    // 非字符串（对象 / 数组 / 数字）和空串都不该走到那里。
    // pluginIds（P2）为准、旧 pluginId 兼容；读回后 pluginId 一律被 pluginIds[0] 覆盖，不让两个字段分叉
    // 账号 id 只认登记表的形状（acc-xxxxxxxx）；坏值当没有，不能让一个乱写的字符串走到 agentChat:start
    accountId: typeof pane.accountId === 'string' && (pane.accountId === DEFAULT_ACCOUNT_ID || ACCOUNT_ID_RE.test(pane.accountId)) ? pane.accountId : undefined,
    // scenarioPackId 同样会被原样送进 agentChat:start：非字符串（磁盘上的 JSON 被手改）一律当没有，
    // 不靠裸的 pane 展开带过去——那样没有类型闸门
    scenarioPackId: typeof pane.scenarioPackId === 'string' ? pane.scenarioPackId : undefined,
    ...((): Pick<AgentPane, 'pluginIds' | 'pluginId' | 'dock'> => {
      const ids = pluginIdsOf(pane)
      return { pluginIds: ids.length ? ids : undefined, pluginId: ids[0], dock: sanitizeDock(pane.dock, ids) }
    })()
  }
}
