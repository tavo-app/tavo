export type HandoffIssueCode='json'|'fence'|'object'|'duplicate'|'missing'|'extra'|'type'|'value'|'name'|'rule'|'declaration'
export type HandoffIssue={code:HandoffIssueCode;field?:string;expected?:string}
export type HandoffCheck={pass:boolean;issues:HandoffIssue[]}
export function readContract(s:unknown):{canonical:string;fields:Record<string,unknown>;issue?:undefined}|{issue:HandoffIssue;canonical?:undefined;fields?:undefined}
export function checkDelivery(s:unknown,declaration:string):HandoffCheck
