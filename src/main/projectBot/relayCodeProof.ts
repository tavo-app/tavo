// Summary-only projection for the workbench and sealed history. No paths are opened; nothing
// returned by this module is a grant, a worker command, or a replayable artifact.
import { safeArtifactNames } from './relayArtifacts.ts'
import type { RelayTextDelivery } from './relayFlow.ts'
import type { BotRelayCodeReceipt, BotRelayCodeScope } from '../../shared/botRelayProposal.ts'
const keys=(o:unknown,names:readonly string[]):o is Record<string,unknown> =>
  !!o && typeof o==='object' && !Array.isArray(o) && Object.keys(o).length===names.length && names.every(n=>Object.hasOwn(o,n))
const version=(s:unknown,pattern:RegExp):s is string=>typeof s==='string' && pattern.test(s)
const commit=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const digest=/^[a-f0-9]{64}$/
const deliveryId=/^(?:[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}|tm-[a-z0-9]{1,16}-[a-z0-9]{1,16})$/

export function isCodeScope(o:unknown):o is BotRelayCodeScope {
  return keys(o,['baseCommit','files']) && version(o.baseCommit,commit) && !/^0+$/.test(o.baseCommit) && Array.isArray(o.files) && safeArtifactNames(o.files)
}
export function isCodeReceipt(o:unknown,scope:BotRelayCodeScope):o is BotRelayCodeReceipt {
  return keys(o,['deliveryId','files']) && version(o.deliveryId,deliveryId) && Array.isArray(o.files) &&
    o.files.length===scope.files.length && o.files.every((f,i)=>keys(f,['name','sha256']) && f.name===scope.files[i] && version(f.sha256,digest))
}
export function sealedCodeReceipt(d:RelayTextDelivery|undefined,scope:BotRelayCodeScope):BotRelayCodeReceipt|undefined {
  if(!d?.files)return
  const r={deliveryId:d.pin.deliveryId,files:d.files.map(({name,sha256})=>({name,sha256}))}
  return isCodeReceipt(r,scope)?r:undefined
}
