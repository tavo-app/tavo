/** Restore candidates are never task-capable. Unknown IPC defaults to deny.
 * Normal windows keep their existing permissions; this only adds restrictions. */
const reads=new Set([
 'chatImages:read','idleRecovery:status','prefs:get','projects:list','spaces:list','roles:list','board:list','canvas:load','fs:readDir','fs:readImageFile',
 'agentChat:listClis','agentChat:hookStatus','agentChat:modelCatalog','agentChat:resumeOwner','agentChat:planCardRead',
 'agentHistory:load','agentHistory:list','agentChat:listSessions','cliAuth:check','cliAuth:installSnapshot',
 'runtime:monitor','runtime:waiting','phone:status','usage:query','quota:snapshot',
 'quota:get','quota:read','update:check','update:current','update:latest','cliUpdates:get','omp:status',
 'omp:listModels','omp:loginInFlight','omp:usage','plugins:list','plugin:list','skill:status',
 'agentChat:acpPeek', // 新 agent 的只读状态（P2c-2 任务 1）：恢复出来的空对话一挂上就问，绝不起进程；检测（agentChat:acpPrecheck）会起，不进这里
 'secrets:status','shortcuts:get','gantt:list','gantt:planList','footprint:list','browser:favorites','browser:routes',
 'capabilities:status','app:gpuInfo','dict:userTerms','rules:list',
 'perf:tier', // 本机档位快照（2026-10-19）：只读
 'projects:state', // 项目列表文件坏了且已留底（0 期终审修复）：侧栏空状态读一次，只读
 'localPage:state', // 本机网页提示条的补取（任务 7）：dom-ready 时读一次，只读；允许联网 / 开窗是操作，不进这里
 'canvas:state', // 画布存档在盘上是 missing / ok / corrupt（首启 C 期任务 10）：loadCanvas 读一次，只读
 'app:loginPathSettled', // 登录 shell 的 PATH 合并完没有（首启 C 期任务 6）：首启引导等它回来重查一次三家，只读
 'prefs:getPermissions', // 设置 › 权限与安全的当前三项（2026-11-18）：和 prefs:get 一样只读；应用（prefs:applyPermissions）是写，不进这里
 'viewer:status', // 查看器包装没装（文件预览适配器 Task 3）：下载闸挂上时问一次，只读；下载（viewer:download）与取消是操作，不进这里
 'viewer:probe', // 重查看器打开前问文件过不过闸（Task 4）：只 realpath + stat，只读
 'viewer:openTicket', // 重查看器加载前领一次性票据（Task 4 修补轮）：同一道闸 + 内存里记一张票，不碰盘上任何东西；恢复中的候选窗口也要能把查看器重新挂上
 'viewer:release', // 拆查看器时放掉自己那张票的会话（终审 M-1）：只动内存里的票据 / 会话表；候选窗口拆查看器也得放得掉，不算用户在操作
 'statusLedger:read' // 状态账（2026-10-28）：候选窗口读不到会拿空账当真，之后第一次写就把账盖掉
])
const controls=new Set(['idleRecovery:seal','idleRecovery:bootstrap','idleRecovery:reply','idleRecovery:ready','idleRecovery:test'])
// perf:startupMark 只进 passive、不进 reads：普通窗口打点不打断闲置恢复；恢复中的候选窗口调用直接被拒（它的打点按进程启动算是几小时，会把档位误降）
// web:snapshot 同理：网页节点离开视口时顺手截的封面（AI 移镜头也会触发），不算用户在操作；候选窗口调用被拒，调用方吞掉
// canvas:lodCapture 同理：画布低倍缩放停下时给节点拍快照（画布流畅度 P2），不算用户在操作
// agentChat:inUse 同理：渲染层每 30 秒报一次「在用」的会话（档位 P3 会话预算），是定时上报不是操作
const passive=new Set([...reads,'island:state','island:update','diag:event','canvas:save','canvas:save-sync','agentHistory:save','perf:startupMark','web:snapshot','canvas:lodCapture','agentChat:inUse','statusLedger:put','app:firstRunOpen'])
// statusLedger:put 同理：渲染层状态变化时整集合写账，不算用户在操作；候选窗口不在 reads 里写账会被拒
// app:firstRunOpen 同理（首启 A 期 F4）：渲染层报首启层开合、主进程据此把系统菜单两项置灰，是状态同步不是操作；候选窗口被拒（它不是主窗口，主进程本来也不认）
export function createRecoveryAdmission(){
 const candidates=new Set<number>(),retired=new Set<number>(),pending=new Map<number,number>()
 let generation=0
 return {
  candidate(id:number){candidates.add(id)},
  isCandidate:(id:number)=>candidates.has(id),
  retire(id:number){candidates.delete(id);retired.add(id)},
  promote(id:number){candidates.delete(id)},
  generation:()=>generation,
  activity(){generation++},
  pending:()=>[...pending].filter(([id])=>!candidates.has(id)&&!retired.has(id)).reduce((sum,[,n])=>sum+n,0),
  enter(id:number,channel:string):()=>void{
   if(retired.has(id))throw Error('恢复前的窗口已关闭，请在当前窗口重试')
   if(candidates.has(id)&&!reads.has(channel)&&!controls.has(channel))throw Error('恢复中的窗口暂不能启动操作: '+channel)
   if(controls.has(channel))return()=>{}
   if(!candidates.has(id)&&!passive.has(channel))generation++
   pending.set(id,(pending.get(id)??0)+1)
   let done=false
   return()=>{if(done)return;done=true;const n=(pending.get(id)??1)-1;if(n)pending.set(id,n);else pending.delete(id)}
  }
 }
}
export const recoveryAdmission=createRecoveryAdmission()
