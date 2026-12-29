import {CLAUDE_AGENT_ID} from './agentIds.ts'
// The native interactive Claude handoff is a separate transport, not a text receipt.
export type FileRole='builder'|'inspector'
export type FileModel={model:string;effort:string}
export type FilePhase='building'|'review'|'inspecting'|'passed'|'returned'|'cancelled'|'interrupted'
export type FileBatch={phase:FilePhase;builder:FileModel;inspector:FileModel;digest?:string;size?:number;preview?:string;readDigest?:string;reason?:string}
export type FileArchive={kind:'claude-file';state:'recorded';phase:FilePhase;digest?:string;readDigest?:string;reason?:string}
export type ClaudeFileAction='view'|'prepare'|'prepare-with-rules'|'accept'|'reject'|'cancel'
export type ClaudeProfileCheck='ready'|'runtime'|'role-denied'|'unverified'|'rules'
export type ClaudeFileView={revision:string;available:boolean;batch:FileBatch|null;command?:string;gate?:'platform'|'policy'|'changed'|'other-batch'|'batch-unknown'|Exclude<ClaudeProfileCheck,'ready'>}
export const supportsClaudeFile=(id:unknown):id is typeof CLAUDE_AGENT_ID=>id===CLAUDE_AGENT_ID
