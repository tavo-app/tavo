// Local transcript chrome, never turns, work instructions, or a grant.
export type ReceiptState='ready'|'blocked'|'claiming'|'running'|'delivered'|'approved'|'reported'|'passed'|'returned'|'notRun'|'unknown'|'failed'|'stopped'
export type ReceiptStage='proposal'|'confirmed'|'dispatch'|'build'|'review'|'externalReview'|'released'|'inspect'|'done'|'returned'|'cancelled'|'interrupted'|'failed'|'unknown'
export type RoleReceipt={state:ReceiptState;text?:string}
export type ReceiptFacts={stage:ReceiptStage;builder:RoleReceipt;inspector:RoleReceipt;note?:string;decision?:{route:'subscription'|'claude-file';digest:string;accept:boolean}}
export type BotTimelineRow=ReceiptFacts & {id:string;revision:string|null;current?:true;recordedAt?:number|null;title?:string;originRequestId:string|null;source:'proposal'|'subscription'|'claude-file'|'hosted'}
export type BotTimelinePage={rows:BotTimelineRow[];nextCursor:string|null}
