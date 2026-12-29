// A project-relative receipt is a label, never a filesystem or launch capability.
export interface BotWorkFile {
 name:string; oldSha:string; newSha:string; kind:'text'|'binary'|'unchanged'; line:number; removed:number; added:number
}
export interface BotWorkDiff {baseCommit:string;version:string;files:BotWorkFile[]}
export interface BotPatchPreview {version:string;files:{name:string;before:string[];after:string[];clipped:boolean;eolChange?:'added'|'removed'}[]}
export type BotWorkRole='builder'|'inspector'
export interface BotWorkTask {
 role:BotWorkRole; taskId:string; dispatchId:string
 state:'prepared'|'issuing'|'started'|'delivered'|'deciding'|'approved'|'retired'
 tree?:string; cwd?:{kind:'tree'|'snapshot';label:string}
 diff?:BotWorkDiff; deliveryId?:string; inputVersion?:string; inputDeliveryId?:string
}
export interface BotWorkView {tasks:BotWorkTask[]; connection:'attached'|'history'|'unverified'; recovery:'attached'|'not-started'|'unknown'|'awaiting-review'|'review-unknown'|'closed'; canReadPatch:boolean}
