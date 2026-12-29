// The same private registrar is used by the app and the isolated Electron smoke test.
// No command, process ID, approval, host handle or policy can be supplied through preload.
import type { WebContents } from 'electron'
import { guardedHandle } from '../ipcGuard.ts'
import type { BotConversationKey } from '../../shared/botConversation.ts'
import type { BotRelayProposal, BotRelayExecutionView, BotRelayClaudePreflight, BotRelayBindingResult, BotRelayBindingView } from '../../shared/botRelayProposal.ts'
import type { BotReply } from '../../shared/projectBot.ts'
import { BotStoreError } from './ownedFiles.ts'

interface RelayIpcHost {
  bindingView?(owner:WebContents,k:BotConversationKey,revision:string):BotRelayBindingView
  bindingAction?(owner:WebContents,k:BotConversationKey,revision:string,mode:'save'|'verify',accountId:string,expectedId:string|null):Promise<BotRelayBindingResult>
  claudePreflight?(owner:WebContents,k:BotConversationKey,revision:string):Promise<BotRelayClaudePreflight>
  watch(w: WebContents): void
  patch?(owner:number,k:BotConversationKey,revision:string,runId:string,version:string):import('../../shared/botTaskWork.ts').BotPatchPreview
  status(owner: number, k: BotConversationKey): BotRelayExecutionView
  start(owner: number, k: BotConversationKey, seen: BotRelayProposal): Promise<BotRelayExecutionView>
  cancel(owner: number, k: BotConversationKey, runId: string): BotRelayExecutionView
}
async function reply<T>(fn: () => T | Promise<T>): Promise<BotReply<T>> {
  try { return { ok: true, value: await fn() } }
  catch (e) { return { ok: false, code: e instanceof BotStoreError ? e.code : 'storage-failed' } }
}
export function registerRelayExecutionIpc(host: RelayIpcHost): void {
  if(host.bindingView) guardedHandle('botRelaySetup:view',(e,k,revision)=>reply(()=>host.bindingView!(e.sender,k,revision)))
  if(host.bindingAction) guardedHandle('botRelaySetup:action',(e,k,revision,mode,accountId,expectedId)=>reply(()=>{
    host.watch(e.sender);return host.bindingAction!(e.sender,k,revision,mode,accountId,expectedId)
  }))
  if(host.patch)guardedHandle('botRelayRun:patch',(e,k,revision,runId,version)=>reply(()=>host.patch!(e.sender.id,k,revision,runId,version)))
  guardedHandle('botRelayRun:status', (e, k) => reply(() => host.status(e.sender.id, k)))
  if(host.claudePreflight) guardedHandle('botRelayRun:claudePreflight', (e, k, revision) => reply(() => {
    if(!host.claudePreflight)throw new BotStoreError('engine-unavailable')
    host.watch(e.sender);return host.claudePreflight(e.sender, k, revision)
  }))
  guardedHandle('botRelayRun:start', (e, k, seen) => reply(() => { host.watch(e.sender); return host.start(e.sender.id, k, seen) }))
  guardedHandle('botRelayRun:cancel', (e, k, runId) => reply(() => host.cancel(e.sender.id, k, runId)))
}
