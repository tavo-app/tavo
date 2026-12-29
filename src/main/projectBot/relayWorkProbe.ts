// Only native code can announce a checkout/spawn/capture. No new worker capability is introduced.
import fs from 'node:fs';import path from 'node:path'
import type {BotPatchPreview} from '../../shared/botTaskWork.ts'
import type {RelayCommand} from './relayFlow.ts'
import type {WorkEvent} from './relayTaskTrace.ts'
import {isRelayCodeTree,type RelayCodeBase,type RelayCodeTree} from './relayCodeTree.ts'
export interface WorkPort {listen(f:(cmd:RelayCommand,e:WorkEvent)=>boolean,current:(cmd:RelayCommand)=>boolean):void;patch(version:string):BotPatchPreview|null}
export function createLeaseWorkProbe(plan:RelayCodeBase,scratchRoot:string){
 let current:((c:RelayCommand)=>boolean)|undefined,sink:((c:RelayCommand,e:WorkEvent)=>boolean)|undefined,preview:BotPatchPreview|undefined
 const emit=(c:RelayCommand,e:WorkEvent)=>sink?.(c,e)
 return {
  valid:(c:RelayCommand)=>!current||current(c),
  port:{listen(f,owns){if(sink)throw Error('Duplicate observation owner');sink=f;current=owns},patch(version){return preview?.version===version?structuredClone(preview):null}} as WorkPort,
  tree(c:RelayCommand,t:RelayCodeTree){if(!isRelayCodeTree(plan,t))throw Error('Unknown tree')
    emit(c,{kind:'tree',tree:path.relative(plan.projectRoot,t.root)})},
  issue:(c:RelayCommand)=>{if(emit(c,{kind:'issue'})===false)throw Error('Start already issued')},
  deciding:(c:RelayCommand)=>{if(emit(c,{kind:'decide'})===false)throw Error('Decision already issued')},
  started(c:RelayCommand,cwd:string,t?:RelayCodeTree){
   if(fs.realpathSync(cwd)!==cwd)throw Error('Unverified working directory')
   const direct=t&&cwd===t.root
   emit(c,{kind:'start',cwd:{kind:direct?'tree':'snapshot',label:path.relative(direct?plan.projectRoot:scratchRoot,cwd)}})
  },
  async capture(c:RelayCommand,t:RelayCodeTree){
   if(!isRelayCodeTree(plan,t))throw Error('Unknown tree')
   const files=await t.capture(),delta=t.sealedChanges()
   if(!delta)throw Error('Unsealed workspace');emit(c,{kind:'seal',diff:delta.summary});preview=delta.preview;return files
  }
 }
}
