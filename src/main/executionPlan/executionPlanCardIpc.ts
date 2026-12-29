import {archivedCommandOrigin,commandOwner} from '../cloudExecution/evidenceOwner.ts'
import {guardDir} from '../fileAccess/fsGuard.ts'
import fs from 'node:fs'
import { cloudExecution, manualCloudTests } from '../cloudExecution/index.ts'
import { testCardRoute } from '../cloudExecution/testCardRoute.ts'
import type { ManualTestInput } from '../../shared/manualCloudTests.ts'
import { app } from 'electron'
import { guardedHandle } from '../ipcGuard.ts'
import { savedCommandOrigin, resolveNodePlanOwner, resolvePlanOwner } from './executionPlanOwner.ts'
import { foreignCommandLeaf, liveCommandOrigin, allowsManualTestExport, confirmedPlanInterrupt, planCardNodeClaim, planCardSession, planCardSessionForHost, setPlanIdleSink } from '../agentChat/session.ts'
import { completeReportedPlan, stopPlanFlow, withStopGate } from '../agentChat/executionPlanStop.ts'
import { requestExecutionPlanCard } from '../plugins/pluginHost.ts'
import { cardAccept, cardRead, type CardInput } from './executionPlanCardHost.ts'
import type { PlanCardAcceptInput, PlanCardStopInput, PlanCardStopResult, PlanCardResult } from '../../shared/agentChat.ts'

function resolve(input: CardInput): { root: string; ownerKey: string } {
  if (input.sessionId) {
    const session = planCardSession(input.sessionId, input.senderId)
    if (!session) throw Error('会话不属于当前窗口')
    if (input.nodeId && session.agentNodeId !== input.nodeId) throw Error('对话节点与会话不匹配')
    return resolvePlanOwner({ userData: app.getPath('userData'), cwd: session.cwd, sessionId: input.sessionId, agentNodeId: session.agentNodeId, agentLeafId: session.agentLeafId })
  }
  if (!input.nodeId) throw Error('缺少对话节点归属')
  const claim = planCardNodeClaim(input.nodeId)
  if (claim && claim.senderId !== input.senderId) throw Error('对话节点属于另一个窗口')
  return resolveNodePlanOwner(app.getPath('userData'), input.nodeId)
}
function isBusy(input: CardInput): boolean {
  if (input.sessionId) {
    const session = planCardSession(input.sessionId, input.senderId)
    if (!session) throw Error('会话不属于当前窗口')
    return session.busy
  }
  return input.nodeId ? planCardNodeClaim(input.nodeId)?.busy === true : false
}
/** 手机「进度」页读清单用（phone/chatProgress.ts）：同一套归属校验 */
export const planCards = { resolve, request: requestExecutionPlanCard }
const deps = { resolve, request: requestExecutionPlanCard, isBusy }
const stoppedButUnpersisted = new Map<string, number>()
const stoppingSessions = new Set<string>()
const stoppingOwners = new Set<string>()
const stopKey = (senderId: number, ownerKey: string, planId: string): string => `${senderId}:${ownerKey}:${planId}`

async function readWithCompletion(input: CardInput): Promise<PlanCardResult> {
  const result = await cardRead(input, deps)
  if (result.kind !== 'active' || !result.card.steps.every(step => step.status === 'reported_done')) return result
  try {
    const owner = resolve(input)
    const idle = () => !isBusy(input) && !(input.sessionId && stoppingSessions.has(input.sessionId)) && !stoppingOwners.has(stopKey(input.senderId, owner.ownerKey, result.card.planId))
    await completeReportedPlan(result.card.planId, {
      idle,
      read: async () => await requestExecutionPlanCard('host/card-read', owner) as typeof result.card | null,
      write: async args => requestExecutionPlanCard('host/card-complete', owner, args)
    })
    return cardRead(input, deps)
  } catch { return cardRead(input, deps) } // CAS race: newest active card must remain visible.
}

async function stop(input: CardInput & PlanCardStopInput): Promise<PlanCardStopResult> {
  try {
    const owner = resolve(input)
    const current = await cardRead(input, deps)
    if (current.kind !== 'active' || current.card.planId !== input.planId || current.card.version !== input.expectedVersion) throw Error('计划已变化，请刷新后重试')
    if (!input.sessionId && input.nodeId && planCardNodeClaim(input.nodeId)) throw Error('此对话已有受管会话，请从当前会话终止')
    const result = await withStopGate(stopKey(input.senderId, owner.ownerKey, input.planId), stoppingOwners, () => withStopGate(input.sessionId, stoppingSessions, () => stopPlanFlow({ planId: input.planId, expectedVersion: input.expectedVersion }, {
      // 空闲会话（陈旧清单的「清除」）不打断：打断会暂停用户队列并 retirePlanTurn，对没在跑的会话是多余副作用；写库前 write 里仍会再判一次忙
      stop: () => input.sessionId && isBusy(input) ? confirmedPlanInterrupt(input.sessionId, input.senderId) : Promise.resolve(true),
      write: args => {
        if (isBusy(input)) throw Error('会话已开始新一轮，计划状态尚未保存')
        return requestExecutionPlanCard('host/card-terminate', owner, args)
      }
    })))
    if (result.kind === 'stopped-unpersisted') stoppedButUnpersisted.set(stopKey(input.senderId, owner.ownerKey, input.planId), Date.now() + 5 * 60_000)
    return result
  } catch (error) { return { kind: 'unavailable', error: error instanceof Error ? error.message : String(error) } }
}

async function retryTermination(input: CardInput & { planId: string }): Promise<PlanCardStopResult> {
  try {
    const owner = resolve(input)
    const key = stopKey(input.senderId, owner.ownerKey, input.planId)
    if ((stoppedButUnpersisted.get(key) ?? 0) < Date.now()) throw Error('没有可重试的已停止任务')
    if (isBusy(input)) throw Error('会话已重新运行，不能重试终止写入')
    const current = await cardRead(input, deps)
    if (current.kind !== 'active' || current.card.planId !== input.planId) throw Error('计划状态已经变化')
    await requestExecutionPlanCard('host/card-terminate', owner, { planId: input.planId, expectedVersion: current.card.version })
    stoppedButUnpersisted.delete(key)
    stoppingOwners.delete(key)
    if (input.sessionId) stoppingSessions.delete(input.sessionId)
    return { kind: 'terminated' }
  } catch (error) { return { kind: 'unavailable', error: error instanceof Error ? error.message : String(error) } }
}

export function registerExecutionPlanCardHandlers(): void {
  setPlanIdleSink(sessionId => {
    if (stoppingSessions.has(sessionId)) return
    const session = planCardSessionForHost(sessionId)
    if (!session || session.busy) return
    void readWithCompletion({ senderId: session.senderId, sessionId, nodeId: session.agentNodeId }).catch(() => {})
  })
  guardedHandle('agentChat:temporaryCommandEvidence',(e,ref:{historyKey?:string;resumeId?:string;sessionId?:string})=>{
    if(!ref)return []
    const service=cloudExecution()
    if(!service.hasCommandEvidence())return []
    const live=ref.sessionId?liveCommandOrigin(ref.sessionId,e.sender.id):undefined
    if(ref.sessionId&&(!live||live.node))return []
    const rows=new Map<string,import('../../shared/manualCloudTests.ts').CloudCommandEvidence>()
    try{
      if(live)for(const row of service.commandEvidence(fs.realpathSync(live.root),live.owner))rows.set(row.id,row)
      const archived=archivedCommandOrigin(app.getPath('userData'),ref.historyKey,live?.resumeId??ref.resumeId)
      if(archived?.owner&&guardDir(archived.root).ok&&!foreignCommandLeaf(archived.leaf,e.sender.id)&&(!live||
        (archived.root===fs.realpathSync(live.root)&&archived.owner===commandOwner({...live,agentLeafId:archived.leaf}))))
        for(const row of service.commandEvidence(archived.root,archived.owner))rows.set(row.id,row)
    }catch{/* fail closed; never fall back to a project-wide list */}
    return [...rows.values()]
  })
  guardedHandle('agentChat:cloudEvidence',(e,ref:{nodeId?:string;sessionId?:string})=>{
    try {
      const live=ref?.sessionId?liveCommandOrigin(ref.sessionId,e.sender.id):undefined
      const temp=!!live&&!live.node&&(!ref.nodeId||live.leaf===ref.nodeId)
      const owner=resolve({senderId:e.sender.id,nodeId:temp?undefined:ref?.nodeId,sessionId:ref?.sessionId})
      const service=cloudExecution()
      const key=live?.owner??(service.hasCommandEvidence()&&!ref.sessionId&&ref.nodeId?savedCommandOrigin(app.getPath('userData'),ref.nodeId,owner.root):undefined)
      let presets:ReturnType<ReturnType<typeof manualCloudTests>['profiles']>=[]
      try{if(owner.ownerKey.startsWith('node:'))presets=manualCloudTests().profiles(owner)}catch{/* corrupt/revoked grant never hides the receipt */}
      return {presets,canSubmit:!!ref.sessionId&&!!live&&fs.realpathSync(live.root)===owner.root&&allowsManualTestExport(ref.sessionId,e.sender.id),tests:manualCloudTests().evidence(owner),commands:service.commandEvidence(live?fs.realpathSync(live.root):owner.root,key)}
    }catch{return null}
  })
  guardedHandle('agentChat:planCardHistory', async (e,ref:{nodeId?:string;sessionId?:string},offset=0)=>{
    if(!Number.isSafeInteger(offset)||offset<0)return null
    try {return await requestExecutionPlanCard('host/card-history',resolve({senderId:e.sender.id,nodeId:ref?.nodeId,sessionId:ref?.sessionId}),{offset})} catch {return null}
  })
  guardedHandle('agentChat:planCloudTest', (e,input:ManualTestInput) => {
    const ref={senderId:e.sender.id,nodeId:input?.nodeId,sessionId:input?.sessionId}
    return testCardRoute(input,{runs:manualCloudTests,resolve:()=>resolve(ref),active:async(src,version)=>{
      // New exports are personal, explicitly registered project-root snapshots, not a role's
      // sibling worktree. Recovery only reads the ledger under the original authenticated owner.
      const live=ref.sessionId && planCardSession(ref.sessionId,e.sender.id)
      if(!live || !ref.sessionId || !allowsManualTestExport(ref.sessionId,e.sender.id) || fs.realpathSync(live.cwd)!==src.root)return false
      const v=await cardRead(ref,deps)
      return v.kind==='active' && v.card.planId===src.planId && v.card.version===version &&
        v.card.steps.some(s=>s.stepId===src.stepId && s.status!=='reported_done' && !s.accepted)
    }})
  })
  guardedHandle('agentChat:planCardRead', (e, ref: { nodeId?: string; sessionId?: string }) =>
    readWithCompletion({ senderId: e.sender.id, nodeId: ref?.nodeId, sessionId: ref?.sessionId }))
  guardedHandle('agentChat:planCardAccept', (e, input: PlanCardAcceptInput) =>
    input.sessionId && stoppingSessions.has(input.sessionId)
      ? { kind: 'unavailable', error: '正在终止本次任务' }
      : cardAccept({ ...input, senderId: e.sender.id }, deps))
  guardedHandle('agentChat:planCardStop', (e, input: PlanCardStopInput) =>
    stop({ ...input, senderId: e.sender.id }))
  guardedHandle('agentChat:planCardRetryTermination', (e, input: { nodeId?: string; sessionId?: string; planId: string }) =>
    retryTermination({ ...input, senderId: e.sender.id }))
}
