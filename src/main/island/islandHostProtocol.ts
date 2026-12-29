import type {IslandAction, IslandState} from '../../shared/types.ts'
import {parseDropFiles, parseDropOp, type DropFilesEvent, type DropOp} from '../../shared/islandDrop.ts'
import {taskIdOfNotice} from '../../shared/noticeLabel.ts'
import {tm} from '../../shared/i18n/current.ts'
export const HOST_FRAME_LIMIT = 256 * 1024
export type HostEvent = {v:1;generation:string} & (
 | {type:'ready'} | {type:'resize';w:number;h:number} | {type:'hold';value:boolean;pointerOnIsland:boolean}
 | {type:'action';action:IslandAction}
 // 点到了岛以外的地方（桌面、别的软件）：宿主的全局鼠标监听只在岛展开着时才报，主进程据此把岛收起
 | {type:'outside'}
 // 拖文件进岛（2026-12-21）：files 由宿主自己发（带路径，页面看不见）；drop 是页面上的动作（选对话 / 发送 / 取消…）
 | {type:'files';event:DropFilesEvent} | {type:'drop';op:DropOp})
const record=(v:unknown):v is Record<string,unknown>=>!!v && typeof v==='object' && !Array.isArray(v)
export function decodeHostEvent(line:string,generation:string):HostEvent|null {
 if(Buffer.byteLength(line)>HOST_FRAME_LIMIT)return null
 let m:unknown;try{m=JSON.parse(line)}catch{return null}
 if(!record(m)||m.v!==1||m.generation!==generation)return null
 const base={v:1 as const,generation}
 if(m.type==='ready')return {...base,type:'ready'}
 if(m.type==='outside')return {...base,type:'outside'}
 if(m.type==='files'){const event=parseDropFiles(m.event);return event&&{...base,type:'files',event}}
 if(m.type==='drop'){const op=parseDropOp(m.op);return op&&{...base,type:'drop',op}}
 if(m.type==='hold'&&typeof m.value==='boolean')return {...base,type:'hold',value:m.value,pointerOnIsland:m.pointerOnIsland===true}
 if(m.type==='resize'&&typeof m.w==='number'&&typeof m.h==='number'&&Number.isFinite(m.w)&&Number.isFinite(m.h)&&m.w>=18&&m.w<=760&&m.h>=16&&m.h<=420)return {...base,type:'resize',w:m.w,h:m.h}
 if(m.type==='action'&&record(m.action)){
  const a=m.action
  if(!['focus','dismiss','approve','mini','unmini','openFile'].includes(String(a.type))||typeof a.key!=='string'||a.key.length>1024)return null
  if(a.type==='approve'&&(!Number.isSafeInteger(a.choice)||Number(a.choice)<0||typeof a.rev!=='string'||a.rev.length>128))return null
  if(a.type==='openFile'&&(typeof a.node!=='string'||!a.node||a.node.length>256))return null
  return {...base,type:'action',action:{type:a.type as IslandAction['type'],key:a.key,...(a.type==='openFile'?{node:a.node as string}:{}),...(a.type==='approve'?{choice:a.choice as number,rev:a.rev as string}:{})}}
 }
 return null
}
/** 宿主只能对它**真正显示过**的内容动作：按 hostPresentation 的结果核对，被换成「回终端查看」的审批没有按钮也就无权批准。 */
export function allowHostAction(a:IslandAction,state:IslandState):boolean {
 if(a.type==='mini'||a.type==='unmini')return a.key===''
 if(a.type==='dismiss')return state.notices.some(n=>n.id===a.key)
 if(a.type==='focus')return a.key===''/* 空闲的岛：只回到软件 */||state.running.some(n=>n.key===a.key)||state.notices.some(n=>taskIdOfNotice(n.id)===a.key)
 if(a.type==='openFile')return !!a.node&&state.notices.some(n=>taskIdOfNotice(n.id)===a.key&&!!n.files?.some(f=>f.nodeId===a.node))
 if(a.type==='approve'){
  // 同一个终端换了下一条请求时 rev 会变；渲染层写回前还会再按 store 现值核对一次
  const n=hostPresentation(state).notices.find(n=>n.kind==='approval'&&taskIdOfNotice(n.id)===a.key)
  return !!n&&!!n.rev&&n.rev===a.rev&&!n.dangerous&&!n.stale&&!!n.options?.some(o=>o.index===a.choice)
 }
 return false
}
/** Byte buffering avoids UTF-8 corruption and enforces a cap before JSON parse. */
export class HostLineDecoder {
 private pending=Buffer.alloc(0)
 private readonly emit:(line:string)=>void
 private readonly limit:number
 constructor(emit:(line:string)=>void,limit=HOST_FRAME_LIMIT){this.emit=emit;this.limit=limit}
 push(chunk:Buffer):void {
  let start=0
  while(start<chunk.length){
   const end=chunk.indexOf(10,start),stop=end<0?chunk.length:end
   if(this.pending.length+stop-start>this.limit)throw Error('host frame limit')
   this.pending=Buffer.concat([this.pending,chunk.subarray(start,stop)])
   if(end<0)return
   const line=this.pending.toString('utf8');this.pending=Buffer.alloc(0);this.emit(line);start=end+1
  }
 }
 end():void{if(this.pending.length)throw Error('partial host frame at EOF')}
}
/** 审批正文/问句/选项任何一处放不下就整条降级成「回终端」，**不截断**：截一半的命令看着像另一条命令。 */
const approvalTooLong=(n:IslandState['notices'][number]):boolean=>
 Buffer.byteLength(n.body??'')>8192||(n.question?.length??0)>1024||(n.options?.length??0)>16||!!n.options?.some(o=>o.label.length>256)
/** Presentation-only copy: oversized approvals become a safe jump-back notice, never a partial command. */
export function hostPresentation(state:IslandState):IslandState {
 const cut=(s:string|undefined,n=1024)=>s?.slice(0,n)
 const result:IslandState={foreground:state.foreground,mini:state.mini,focus:state.focus,notch:state.notch,
  running:state.running.slice(0,64).map(n=>({key:n.key,project:cut(n.project,256)??'',term:cut(n.term,256)??'',startedAt:n.startedAt,
   projectName:cut(n.projectName,256),space:cut(n.space,256),goal:cut(n.goal,256),harness:cut(n.harness,64)})),
  notices:state.notices.slice(0,32).map(n=>({id:n.id,kind:n.kind,...(n.muted?{muted:true as const}:{}),project:cut(n.project,256)??'',term:cut(n.term,256)??'',at:n.at,
   projectName:cut(n.projectName,256),space:cut(n.space,256),goal:cut(n.goal,256),harness:cut(n.harness,64),background:cut(n.background,256),
   ...(n.files?.length?{files:n.files.slice(0,4).map(f=>({nodeId:cut(f.nodeId,256)??'',title:cut(f.title,256)??''})),...(n.filesMore?{filesMore:n.filesMore}:{}),...(n.replyUnread?{replyUnread:true}:{})}:{}),
   rev:n.rev,paneKind:n.paneKind,ask:cut(n.ask),answer:cut(n.answer,2048),roundMs:n.roundMs,totalMs:n.totalMs,model:cut(n.model,128),effort:cut(n.effort,128),agent:n.agent,
   ...(approvalTooLong(n) ? {question:tm('island.approvalTooLong'),dangerous:true,options:[]} :
    {question:n.question,body:n.body,dangerous:n.dangerous,stale:n.stale,options:n.options?.map(o=>({index:o.index,label:o.label}))??[]})
  }))}
 while(Buffer.byteLength(JSON.stringify(result))>240000 && result.notices.length>1)result.notices.pop()
 while(Buffer.byteLength(JSON.stringify(result))>240000 && result.running.length>1)result.running.pop()
 return result
}
