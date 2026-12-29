import {useCallback,useSyncExternalStore} from 'react'
import type {BotConversationTurn} from '../../../../shared/botConversation.ts'
import type {BotMessage} from './useBotComposer.ts'

/** id 就是请求号：发到一半没等到回执、放回队列再发，主进程按同一个号认，不会跑两遍 */
export interface QueuedBotMessage extends BotMessage {id:string;retryOf?:string}
export interface BotQueue {
  items:readonly QueuedBotMessage[]
  /** 上一条没发出去（登录失效、模型不可用…）：停下等用户处理 */
  held:boolean
  /** 用户已经知道「这一句被停 / 没成」：它不再挡后面的 */
  seen?:string
  /** Bot 正好又自己忙起来了（成员交活）：过一会儿再试 */
  cooling:boolean
}
export const QUEUE_MAX=20
const EMPTY:BotQueue={items:[],held:false,cooling:false}
const queues=new Map<string,BotQueue>(),watchers=new Set<()=>void>()
export const botQueueOf=(scope:string):BotQueue=>queues.get(scope)??EMPTY
function put(scope:string,next:BotQueue):void{
  // 空队列只剩「在冷却」要记；seen 随队列一起清，下次排队时重新认
  if(next.items.length||next.cooling)queues.set(scope,next);else queues.delete(scope)
  for(const w of [...watchers])w()
}
const settled=(last:BotConversationTurn|undefined)=>last&&(last.status==='stopped'||last.status==='failed')?last.requestId:undefined

/** last = 此刻最后一句：它要是早就停了 / 没成，用户是看着它排的队，不算新的意外 */
export function enqueueBot(scope:string,m:QueuedBotMessage,last:BotConversationTurn|undefined):boolean{
  const q=botQueueOf(scope)
  if(q.items.length>=QUEUE_MAX)return false
  put(scope,{...q,items:[...q.items,m],seen:q.items.length?q.seen:settled(last)})
  return true
}
/** 拿走一条（取消 / 开始发） */
export function takeQueued(scope:string,id:string):QueuedBotMessage|undefined{
  const q=botQueueOf(scope),m=q.items.find(x=>x.id===id)
  if(m)put(scope,{...q,items:q.items.filter(x=>x.id!==id)})
  return m
}
/** 没发出去，放回队首。hold = 停下等用户点「继续」 */
export function returnQueued(scope:string,m:QueuedBotMessage,hold:boolean):void{
  const q=botQueueOf(scope)
  put(scope,{...q,items:[m,...q.items.filter(x=>x.id!==m.id)],held:hold||q.held})
}
export function coolQueue(scope:string,ms=1500):void{
  put(scope,{...botQueueOf(scope),cooling:true})
  setTimeout(()=>put(scope,{...botQueueOf(scope),cooling:false}),ms)
}
/** 用户点「继续」 */
export function resumeQueue(scope:string,last:BotConversationTurn|undefined):void{
  put(scope,{...botQueueOf(scope),held:false,seen:settled(last)})
}
/** 停着没往下发：上一条没发出去，或者刚才那一句被停 / 出错了——接着自动发会让人停不下来 */
export const queuePaused=(q:BotQueue,last:BotConversationTurn|undefined):boolean=>{
  const bad=settled(last)
  return q.items.length>0&&(q.held||bad!==undefined&&bad!==q.seen)
}
const subscribe=(cb:()=>void)=>{watchers.add(cb);return ()=>{watchers.delete(cb)}}
export const useBotQueue=(scope:string):BotQueue=>useSyncExternalStore(subscribe,useCallback(()=>botQueueOf(scope),[scope]))
