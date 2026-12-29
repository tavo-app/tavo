import {CLAUDE_WRITE_TOOLS,CLAUDE_SHELL_TOOLS,OMP_WRITE_TOOLS,type RoleBounds} from './roleBinding.ts'
import {isIsolatedCwd} from './roleWorktree.ts'
import {isBuiltinAgentId,type BuiltinAgentId} from './agentIds.ts'
import type {SessionBrief} from './agentChat.ts'
export interface RoleAccessSummary {
 /** 内置三家各自的身份；`'acp'`：没有内置身份的 agent（声明表里的 ACP agent、认不出的 id），回执一律是 `unverifiedAccess`。
  *  `'acp'` 是保留的占位（P2b 也不换成真 id）：RoleSafetyPanel 的词典键只认内置三家与 `chat.roleSafety.acp`（不带 agent 名）；
  *  要带 agent 名字的那句 P2c-2 另取名字（评审 N9）。 */
 cli:BuiltinAgentId|'acp'; writeTools:'restricted'|'sandboxed'|'inherit'|'unverified'; localSandbox:'read-only'|'workspace-write'|'danger-full-access'|'unverified';
 /** approval：`host` Claude 自己的权限设置 · `et` TAVO harness 的审批档 · `no-native` Codex（没有原生审批） · `tavo` 没实测过的 agent，TAVO 逐次问（宿主审批） */
 shell:'restricted'|'inherit'|'unverified'; approval:'host'|'et'|'no-native'|'tavo'; external:'separate';guardConfigured:boolean;approvalMode?:'always-ask'|'write'|'yolo';nativeSandboxConfirmed?:true
 /** 这条对话被隔离到独立分支（会话目录是项目的一棵工作树）。只在隔离时带 —— 面板据此多显示「写到主工作区 / 提交到分支」两行（isolationReach） */
 isolated?:true
}
/** Store only public scope enums derived from the actual launch flags. Never store argv, MCP config, contracts or paths.
 *  `where` 只用来得出「是不是隔离」这一个布尔（会话目录是不是某个已登记项目的工作树），目录本身不进摘要。
 *  `cli` 收 string（AgentId 放宽后，ACP 通用化 P2b 任务 3）：不是内置三家的一律回 `unverifiedAccess(where)`，不拿它的参数套内置三家的判法。 */
export function launchedRoleAccess(cli:string,args:readonly string[],writeGuard=false,where?:{cwd:string;projects:readonly {path:string}[]}):RoleAccessSummary{
 if(!isBuiltinAgentId(cli))return unverifiedAccess(where)
 const out=roleAccessSummary(cli,undefined)
 if(where&&isIsolatedCwd(where.cwd,where.projects.map(p=>p.path)))out.isolated=true
 if(cli==='codex'){
   const i=args.indexOf('--sandbox'),v=i<0?'':args[i+1]
   out.localSandbox=v==='read-only'||v==='workspace-write'||v==='danger-full-access'?v:'unverified'
   out.writeTools=v==='read-only'?'sandboxed':out.localSandbox==='unverified'?'unverified':'inherit'
   out.shell=args.some((x,i)=>x==='--disable'&&args[i+1]==='shell_tool')?'restricted':'inherit'
 }else if(cli==='claude'){
   const deny=new Set<string>();for(let i=0;i<args.length;i++)if(args[i]==='--disallowedTools'){for(let j=i+1;j<args.length&&!args[j].startsWith('-');j++)deny.add(args[j])}
   out.writeTools=CLAUDE_WRITE_TOOLS.every(x=>deny.has(x))?'restricted':'inherit';out.shell=CLAUDE_SHELL_TOOLS.every(x=>deny.has(x))?'restricted':'inherit';out.guardConfigured=writeGuard&&args.includes('--settings')
 }else{
   const declared=args.find(x=>x.startsWith('--tools='));const set=new Set(declared?.slice(8).split(','))
   out.writeTools=!declared?'unverified':OMP_WRITE_TOOLS.every(x=>!set.has(x))?'restricted':'inherit';out.shell=!declared?'unverified':set.has('bash')?'inherit':'restricted'
   const mode=args.find(x=>x.startsWith('--approval-mode='))?.split('=')[1];if(mode==='always-ask'||mode==='write'||mode==='yolo')out.approvalMode=mode
 }
 return out
}
/** 没有内置身份的 agent 起来之后的回执（ACP 通用化 P2a 任务 2）：它的启动参数套不上内置三家的判法，一律报「没实测」，不猜。
 *  审批是 TAVO 逐次问（宿主审批），记 `tavo`（P2b 任务 3 由 `no-native` 改来：那是 Codex 的取值；这个字段界面没有读的地方，P2a 交接 13）。
 *  隔离判据同 `launchedRoleAccess`。 */
export function unverifiedAccess(where?:{cwd:string;projects:readonly {path:string}[]}):RoleAccessSummary{
 const out:RoleAccessSummary={cli:'acp',writeTools:'unverified',localSandbox:'unverified',shell:'unverified',approval:'tavo',external:'separate',guardConfigured:false}
 if(where&&isIsolatedCwd(where.cwd,where.projects.map(p=>p.path)))out.isolated=true
 return out
}
export type ReportSaveStatus='saved'|'savedUnlogged'|'cancelled'|'unavailable'|'invalid'|'exists'|'failed'
export type ReportSaveResult={status:ReportSaveStatus;relative?:string}
export type RoleMergeResult={status:'merged'|'cancelled'|'unavailable'|'unsafe'|'changed'|'failed';before?:string;candidate?:string}
export function mergerToolAllowed(role:string|undefined,module:string,name:string):boolean{return role!=='merger'||module==='workbench'&&['board_read','merge_preflight','repo_impact'].includes(name)}
export interface RoleMergeReview {before:string;candidate:string;target:string;pre:string;state:'pending'|'passed'|'failed';post?:string}
/** `systemPrompt` = 这个角色的契约送没送到。取值照 `SessionBrief.systemPromptState`（那个记的是整段系统提示），只有一处不同：角色自己没写契约时一律 `none`。
 *  只有通用 ACP 会话、而且报过才有；没有这个键就是没报过（内置三家永远没有），不补默认值，界面也不写（ACP 通用化 P2c-2 任务 10） */
export interface RoleActionView {role:string;review?:RoleMergeReview;receipt?:RoleAccessSummary;reportSequence?:number;canMerge:boolean;systemPrompt?:NonNullable<SessionBrief['systemPromptState']>}
export function strictLocalSupported(cli:string,cloud:boolean):boolean{return cli==='codex'&&!cloud}
/** 起会话前的预览（选角色详情）。`cli` 收 string：不是内置三家的一律回 `unverifiedAccess` 的形状（隔离只看 `opts.isolated`），
 *  不默认当成 Claude —— 否则会把没人执行的限制说成「已收走」、把审批说成 Claude 的权限设置（ACP 通用化 P2b 任务 3，评审 M7②） */
export function roleAccessSummary(cli:string,bounds:RoleBounds|undefined,opts:{sandbox?:string;writeGuard?:boolean;isolated?:boolean}={}):RoleAccessSummary{
 if(!isBuiltinAgentId(cli))return {...unverifiedAccess(),...(opts.isolated?{isolated:true as const}:{})}
 const restricted=bounds?.caps?.write===false||bounds?.caps?.requireLocalReadOnly===true
 return {cli,writeTools:cli==='codex'&&(restricted||opts.sandbox==='read-only')?'sandboxed':restricted?'restricted':'inherit',shell:bounds?.caps?.shell===false?'restricted':'inherit',
 localSandbox:cli!=='codex'?'unverified':restricted?'read-only':opts.sandbox==='read-only'||opts.sandbox==='danger-full-access'?opts.sandbox:'workspace-write',
 approval:cli==='codex'?'no-native':cli==='omp'?'et':'host',external:'separate',guardConfigured:cli==='claude'&&opts.writeGuard===true,...(opts.isolated?{isolated:true as const}:{})}
}
export type MainWriteReach='sandboxReadOnly'|'sandboxOwnDir'|'sandboxOpen'|'claudeSettings'|'etApproval'|'toolsRemoved'|'unknown'
export type CommitReach='na'|'sandboxBlocked'|'ok'|'claudeSettings'|'etApproval'|'unknown'
/**
 * 隔离到独立分支的对话：能不能写到主工作区、能不能自己把改动提交到分支。**只陈述，不拦截**（宿主层没有主工作区写拦截）。
 * 没隔离返回 null（面板不显示这两行）。
 *
 *   · Codex：由沙盒档决定，是硬的。「可改工作区」只放行会话自己的目录（那棵工作树）—— 主工作区写不到，
 *     `git commit` 也做不成（要写的 `.git/worktrees/<名>/index.lock` 在主仓库的 .git 里、沙盒之外）。
 *     这三格 2026-11-25 在 macOS 上实测过（沙盒探针 + 真实模型）；Windows 的沙盒实现不同，没有实测，文案只写档位能推出的结论
 *   · Claude：没有文件沙盒，取决于用户自己的 Claude 权限设置 —— 说的是「没有保证」，不是「一定会越界」
 *   · TAVO harness：只有审批档，没有文件沙盒
 *   · Claude / TAVO harness 上改文件与跑命令的工具都收走了：写不了（只收走改文件的不算，命令行照样能写）
 *   · Codex 启动参数里认不出沙盒档：无法确认，不猜
 *   · 没有内置身份的 agent（`cli: 'acp'`）：它有没有沙盒、审批怎么走都没实测，两行都「无法确认」——不落进 TAVO harness 的审批档（P2a 交接 3）
 */
export function isolationReach(f:RoleAccessSummary):{mainWrite:MainWriteReach;commit:CommitReach}|null{
 if(!f.isolated)return null
 if(f.cli==='acp')return {mainWrite:'unknown',commit:'unknown'}
 if(f.cli==='codex'){
  if(f.localSandbox==='read-only')return {mainWrite:'sandboxReadOnly',commit:'na'}
  if(f.localSandbox==='workspace-write')return {mainWrite:'sandboxOwnDir',commit:'sandboxBlocked'}
  if(f.localSandbox==='danger-full-access')return {mainWrite:'sandboxOpen',commit:'ok'}
  return {mainWrite:'unknown',commit:'unknown'}
 }
 if(f.writeTools==='restricted'&&f.shell==='restricted')return {mainWrite:'toolsRemoved',commit:'na'}
 return f.cli==='claude'?{mainWrite:'claudeSettings',commit:'claudeSettings'}:{mainWrite:'etApproval',commit:'etApproval'}
}
