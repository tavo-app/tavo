import { projectIdOfFrame } from '../../store/canvas/frameProjectId.ts'

// A presentation rollout switch only. Neither setting can create a worker, migrate storage,
// grant execution or start a model. Roll back by changing this release default, never by
// rewriting teamMode on existing projects or touching any ledger.
export type CollaborationEntryPolicy='bot'|'previous'
export const collaborationEntryPolicy:CollaborationEntryPolicy='bot'
export function newCollaborationTarget(tabProject:string|null,top:{id:string;projectId:string|null}|null) {
  if(top){
    if(!top.projectId || (tabProject && tabProject!==top.projectId))return null
    return {projectId:top.projectId,frameId:top.id}
  }
  return tabProject?{projectId:tabProject}:null
}
/** Frame 右键菜单里那条协作开关给不给、给哪一边：开着的随时能关；关着的不能再打开（新的协作从项目 Bot 起），除非入口策略退回旧版 */
export function legacyModeSwitch(existing:boolean,policy:CollaborationEntryPolicy=collaborationEntryPolicy):'turn-off'|'turn-on'|null{
  if(existing)return 'turn-off'
  return policy==='previous'?'turn-on':null
}
export function legacyCardAction(existing:boolean,policy:CollaborationEntryPolicy=collaborationEntryPolicy):'open-bot'|'continue-legacy'|'old-opt-in'{
  if(policy==='bot')return 'open-bot'
  return existing?'continue-legacy':'old-opt-in'
}

/** Never infer this target from selection. For an existing chat, both owners must agree. */
export function frameBotProject(frames: Parameters<typeof projectIdOfFrame>[0], projects: readonly {id: string}[],
  frameId: string, ownerProjectId?: string | null): string | null {
  const id = projectIdOfFrame(frames, frameId)
  return id && (ownerProjectId == null || id === ownerProjectId) && projects.some(p => p.id === id) ? id : null
}
