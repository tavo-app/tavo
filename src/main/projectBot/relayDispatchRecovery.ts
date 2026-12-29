// No executor, PID probe or callback registration on cold read. Even a verified receipt cannot spend twice.
import type {BotWorkTask,BotWorkView} from '../../shared/botTaskWork.ts'
import type {BotRelayPhase,BotRelayCodeReceipt} from '../../shared/botRelayProposal.ts'
export function projectDispatchHistory(tasks:BotWorkTask[],phase:BotRelayPhase,sealed?:BotRelayCodeReceipt):BotWorkView{
 const delivery=tasks.find(t=>t.role==='builder'),inspector=tasks.find(t=>t.role==='inspector'),latest=inspector??delivery
 let recovery:BotWorkView['recovery']='unknown'
 // A delivered event can precede the outer run projection, but contradictory version evidence is never promoted.
 if(sealed&&(!delivery?.diff||delivery.deliveryId!==sealed.deliveryId||delivery.diff.files.length!==sealed.files.length||
   delivery.diff.files.some((f,i)=>f.name!==sealed.files[i].name||f.newSha!==sealed.files[i].sha256)))throw Error('Conflicting delivery')
 if(['completed','declined','cancelled','failed','interrupted'].includes(phase))recovery='closed'
 else if(phase==='testing'&&!inspector)return {tasks:[],connection:'unverified',recovery:'unknown',canReadPatch:false}
 else if(latest?.state==='deciding')recovery='review-unknown'
 else if(latest?.state==='delivered')recovery='awaiting-review'
 else if(latest?.state==='prepared'||(!latest&&phase==='building')||latest?.state==='approved'&&latest.role==='builder')recovery='not-started'
 return {tasks,connection:'history',recovery,canReadPatch:false}
}
