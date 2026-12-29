// Main-only live witness. Never serialized into StartParams, a transcript or an MCP argument.
import type {ChatEvent} from '../../shared/agentChat.ts'
import type {BotConversationKey,BotConversationUsage} from '../../shared/botConversation.ts'
import {createNativeClaudeReceipts} from '../projectBot/conversationUsage.ts'
export interface BotSessionWitness {
  readonly senderId:number
  readonly key?:BotConversationKey
  /** 现在挂着的窗格。切视图 / 换空间会换一个，起会话时记下的那个随时作废，所以是函数不是值 */
  pane?():import('../../shared/botToolConversation.ts').BotToolPane|undefined
  /** 执行清单挂在哪个画布节点上。同理：关掉窗格再打开，节点就换了 */
  planNodeId?():string|undefined
  current():boolean
  /** 窗格不在了、会话还留着（派出去的人还在干活）。这期间 current() 为假：工具、投递、审批一律按「不在」算 */
  parked?():boolean
  /** 用户这一条正在准备（查登录、核模型要几秒），还没交给会话。成员的交付先让一让，别抢在用户前面开跑 */
  sending?():boolean
  /** Projection only: lifecycle witness, never used to admit a tool or approval. */
  observeCurrent?():boolean
  /** usage：只在 turn.done 上、且这一轮 CLI 真报了结果行时才有（noteBotLine） */
  onEvent(event:ChatEvent,sessionId?:string,usage?:BotConversationUsage):void
  request?():string|undefined
  /** 宿主自己要停这个会话了（运行中心关闭服务 / 取消任务 / 终止清单 / 退出应用），在杀进程之前同步调一次：
   *  这一轮随后补出来的 interrupted turn.done 才记「已停止」而不是「失败」。空闲回收不调（那是失败） */
  hostStop?():void
  propose?(args:unknown):unknown
}
const issued=new WeakSet<object>(),bound=new Map<string,BotSessionWitness>()
/** 本次启动里当过 Bot 主对话的会话号（号不重用）。会话没了以后还认得出它是 Bot，见 wasBotSession */
const ever=new Set<string>()
export function createBotSessionWitness(input:BotSessionWitness):BotSessionWitness {
  const w=Object.freeze({...input});issued.add(w);return w
}
export function validBotSessionWitness(w:unknown,senderId:number):w is BotSessionWitness {
  if(!w||typeof w!=='object'||!issued.has(w))return false
  const v=w as BotSessionWitness
  try{return v.senderId===senderId&&v.current()===true}catch{return false}
}
export function bindBotSession(id:string,w:BotSessionWitness):void {
  if(bound.has(id)||!validBotSessionWitness(w,w?.senderId))throw Error('invalid Bot session witness')
  bound.set(id,w);ever.add(id)
}
/** 这段 Bot 对话此刻活着的会话号：手机手里的会话号可能是上一次的，或者打开时它还没起来 */
export function botSessionOf(k:BotConversationKey):string|undefined {
  for(const [id,w] of bound)if(w.key&&w.key.projectId===k.projectId&&w.key.botId===k.botId&&w.key.conversationId===k.conversationId)return id
  return undefined
}
/** 成员起会话时上级已经不在表里：上级是 Bot 就要拒绝启动，不能当「没有上级」放行 —— 那样人照样花着钱，活没人收 */
export function wasBotSession(id:string):boolean{return ever.has(id)}
export function botSessionCurrent(id:string):boolean {
  const w=bound.get(id);return !!w&&validBotSessionWitness(w,w.senderId)
}
export function botSessionParked(id:string):boolean {
  const w=bound.get(id);if(!w?.parked)return false
  try{return w.parked()===true}catch{return false}
}
export function botSessionPane(id:string):import('../../shared/botToolConversation.ts').BotToolPane|undefined {
  return botSessionCurrent(id)?bound.get(id)?.pane?.():undefined
}
export function botSessionSending(id:string):boolean {
  return botSessionCurrent(id)&&bound.get(id)?.sending?.()===true
}
/** 切视图时窗格卸一下马上再挂，这个空档里来的工具调用等一等。会话真没了（不是挂起）立刻返回 false，不空等 */
export async function waitBotSession(id:string,ms:number):Promise<boolean> {
  const until=Date.now()+ms
  while(!botSessionCurrent(id)){
    if(!botSessionParked(id)||Date.now()>=until)return false
    await new Promise(r=>setTimeout(r,50))
  }
  return true
}
const held=new Map<string,number>(),starting=new Map<string,ReturnType<typeof setTimeout>>(),arrived=new Map<string,number>()
/** 点头之后，成员的窗格先开、会话稍后才起：这段时间里会话表上还没有人 */
export const BOT_CREW_START_MS=60_000
let holdEnded:(id:string)=>void=()=>{}
/** 占的时限到了、人却没起来：面板上「成员在干活」要重新算一次 */
export function setBotHoldSink(fn:(id:string)=>void):void{holdEnded=fn}
/** 派工确认卡开着时也算「队伍在外」：人还没起来，可这时把会话停了，用户点完头就没人接。
 *  返回的函数只生效一次；派成了给 BOT_CREW_START_MS，多占到第一位成员登记上为止（botCrewArrived），最多这么久 */
export function holdBotSession(id:string):(afterMs?:number)=>void {
  held.set(id,(held.get(id)??0)+1)
  const before=arrived.get(id)??0
  let on=true
  return (afterMs=0)=>{
    if(!on)return
    on=false
    const n=(held.get(id)??1)-1
    if(n>0)held.set(id,n);else held.delete(id)
    // 派工还没返回人就已经登记上了：会话表上看得见，不用再占
    if(afterMs<=0||(arrived.get(id)??0)>before)return
    clearTimeout(starting.get(id))
    const timer=setTimeout(()=>{starting.delete(id);holdEnded(id)},afterMs)
    timer.unref?.();starting.set(id,timer)
  }
}
export function botSessionHeld(id:string):boolean{return held.has(id)||starting.has(id)}
/** 它派的人登记上了一位：往后看会话表就知道队伍在不在外。不是 Bot 派的也可以调，什么都不做 */
export function botCrewArrived(id:string):void {
  if(!held.has(id)&&!starting.has(id))return
  arrived.set(id,(arrived.get(id)??0)+1)
  clearTimeout(starting.get(id));starting.delete(id)
}
/** team_spawn 的结果里有没有人真的起来。用户在确认卡上没点头时是空的，不用占着等谁；看不懂的当有人 */
export function botCrewStarted(result:unknown):boolean {
  try{
    const text=(result as {content:{text:string}[]}).content[0].text
    const spawned=(JSON.parse(text) as {spawned?:unknown}).spawned
    return !Array.isArray(spawned)||spawned.length>0
  }catch{return true}
}
export function botSessionRequest(id:string):string|undefined {
  return botSessionCurrent(id)?bound.get(id)?.request?.():undefined
}
export function botSessionKey(id:string):BotConversationKey|undefined{return botSessionCurrent(id)?bound.get(id)?.key:undefined}
/** 这是哪个 Bot 的哪段对话，挂起时也给：只用来认人（面板上写「由谁派出」、宿主接着派工时找项目），不是放行工具的依据 */
export function botSessionConversation(id:string):BotConversationKey|undefined {
  return botSessionCurrent(id)||botSessionParked(id)?bound.get(id)?.key:undefined
}
export function botSessionPlanOwner(id:string):{key:BotConversationKey;nodeId?:string}|null {
  const w=bound.get(id)
  if(!w)return null
  if(!w.key||!botSessionCurrent(id))throw Error('Bot plan owner expired')
  return {key:w.key,nodeId:w.planNodeId?.()}
}
export function mayControlBotSession(id:string,senderId:number):boolean {
  return botSessionCurrent(id)&&bound.get(id)?.senderId===senderId
}
/** 每个 Bot 原生 Claude 会话、每个 CLI 进程一份用量账（缺陷 A，2026-12-12）。pending 只在产出它的那一行翻译、分发期间有效 */
const receipts=new Map<string,{generation:object|undefined;push:ReturnType<typeof createNativeClaudeReceipts>;pending?:{usage:BotConversationUsage|undefined}}>()
/** session.ts feed 在翻译这一行之前调（只给 owner==='bot' 且 cli==='claude' 的会话）；这一行的事件分发完就调返回的函数收掉。
 *  这样只有这一行结果自己翻出来的 turn.done 拿得到它的用量 —— 宿主自己发的 turn.done 永远借不到别的行的数 */
export function noteBotLine(id:string,line:string,generation:object|undefined):()=>void {
  if(!bound.has(id))return ()=>{}
  let r=receipts.get(id)
  if(!r||r.generation!==generation){r={generation,push:createNativeClaudeReceipts()};receipts.set(id,r)}
  const usage=r.push(line)
  if(usage===null)return ()=>{}
  const own=r;own.pending={usage}
  return ()=>{own.pending=undefined}
}
export function notifyBotSession(id:string,event:ChatEvent):void {
  const w=bound.get(id);if(!w||!(w.observeCurrent?w.observeCurrent():botSessionCurrent(id)))return
  const r=event.k==='turn.done'?receipts.get(id):undefined,usage=r?.pending?.usage
  if(r)r.pending=undefined
  w.onEvent(event,id,usage)
}
/** 宿主主动停 Bot 会话之前调（session.ts 的运行中心 stop / 取消在跑的轮次 / 终止清单 / 退出应用，只在 owner==='bot' 时）。
 *  没绑见证的 id 什么都不做；见证抛错也不能拦住后面的杀进程 */
export function noteBotHostStop(id:string):void {
  try{bound.get(id)?.hostStop?.()}catch{/* 记账失败不能拦住停进程 */}
}
export function proposeBotWork(id:string,args:unknown):unknown {
  const w=bound.get(id);if(!w||!botSessionCurrent(id)||!w.propose)throw Error('Bot proposal unavailable')
  return w.propose(args)
}
export function releaseBotSession(id:string):void{
  bound.delete(id);receipts.delete(id);held.delete(id);arrived.delete(id);clearTimeout(starting.get(id));starting.delete(id)
}
/** Bot 主对话能用的派工工具：派真成员（每次都弹批次确认卡，见 mcpHandler 的 team_spawn）、验收 / 退回 / 追加、看状态、解散。
 *  **只列这四个**：team_report 是成员对上级说话用的；card_team 是另一条组队确认，Bot 只走批次确认卡这一条；以后新加的团队工具默认不给。 */
const BOT_TEAM_TOOLS:ReadonlySet<string>=new Set(['team_spawn','team_send','team_status','team_dissolve'])
const teamTool=(name:string):boolean=>name.startsWith('team_')||name==='card_team'
/** Used at both MCP list AND call; cannot be bypassed by guessing a hidden tool name. */
export function botToolAllowed(owner:string|undefined,current:boolean,name:string):boolean {
  return owner!=='bot'||current&&(!teamTool(name)||BOT_TEAM_TOOLS.has(name))
}
/** 插件自报的工具名不可信：上面放开的四个只认工作台自己的，插件叫这些名字一律不给（否则能冒充派工入口） */
export function botPluginToolAllowed(current:boolean,name:string):boolean {
  return current&&!teamTool(name)
}

/** Claude 的 Agent / Task、Codex 的 multi_agent 不摘（2026-12-23）：分头查资料和普通对话一样用，权限沿用这段会话；
 *  改项目文件要派真成员是 botToolIdentity 里的规矩。omp 的 task 全应用都没开（omp/paths.ts），这里跟着不开 */
export function botCoordinatorBounds(bounds?:import('../../shared/roleBinding.ts').RoleBounds):import('../../shared/roleBinding.ts').RoleBounds {
  return {...bounds,raw:{...bounds?.raw,omp:{removeTools:[...new Set([...(bounds?.raw?.omp?.removeTools??[]),'task'])]}}}
}
/** Bot 说完了一轮，自带的子 agent / 后台命令还在跑，或者跑完了它正要（wakeBy）、正在接着说。bgOngoing 只数会结束的（countsAsOngoing） */
export function botBackgroundOpen(live:{rec:{owner?:string};bgOngoing?:number;wakeBy?:number}|undefined,inFlight:boolean):boolean {
  return live?.rec.owner==='bot'&&((live.bgOngoing??0)>0||inFlight||(live.wakeBy??0)>Date.now())
}
/** A normal leased MCP session does not need the app-wide legacy /invoke token. */
export function botChildEnv(env:NodeJS.ProcessEnv):NodeJS.ProcessEnv {
 const next={...env};delete next.EAS_TERM_TOKEN;return next
}

/** Ordinary applyParams uses explicit empty strings to clear an earlier native override. */
export function nativeNextParams(p:{model?:string;effort?:string}):{model:string;effort:string}{return {model:p.model??'',effort:p.effort??''}}
