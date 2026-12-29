import { isReplyTurn } from './replyTurns.ts'

/** Place each reply's option cards after its last assistant segment, not after history.
 *  一次回答 = 连续几条普通的助手回答；用户消息、压缩线、团队消息卡、失败卡都把前后分开（判据见 replyTurns.ts）。
 *  2026-11-26 之前这里只排除压缩线和团队消息卡，失败卡算在回答里：失败之后不经用户消息又来了回答时，
 *  失败卡上面摆的卡会被挪到它下面去，和摘要 / 文件链接的分法对不上。 */
export function optionPlacement<T extends {role:string;compact?:unknown;team?:unknown;failure?:unknown}>(turns:readonly T[]):number[][] {
 const result:number[][]=turns.map(()=>[])
 let group:number[]=[]
 const flush=()=>{if(group.length)result[group[group.length-1]]=group;group=[]}
 turns.forEach((turn,i)=>{if(isReplyTurn(turn))group.push(i);else flush()})
 flush();return result
}
