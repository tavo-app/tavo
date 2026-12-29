import type { PlanCardRef } from './agentChat.ts'
import type { CloudErrorCode } from './cloudExecution.ts'

export type ManualTestState='accepted'|'running'|'passed'|'test-failed'|'environment-failed'|'interrupted'|'timed-out'|'cancelled'
export interface ManualTestResult { state:ManualTestState; seq:number; exitCode?:number; tail?:string; truncated?:boolean }
export interface ManualTestView {id:string; planId:string; stepId:string; presetId:string; head:string; snapshotDigest:string; at:number;
 observation:'received'|'unknown'|'stop-unconfirmed'; result?:ManualTestResult}
export interface ManualTestPreview {id:string;expires:number;presetId:string;version:number;entry:string;files:string[];node:string;nodeVersion:string;maxSeconds:number}
export type ManualTestInput = PlanCardRef & {planId:string;stepId:string} & (
 {action:'list'} | {action:'preview';preset:string;expectedVersion:number} |
 {action:'submit';id:string;expectedVersion:number} | {action:'status'|'cancel';id:string})
export type ManualTestReply =
 {ok:false;error:CloudErrorCode} | {ok:true;action:'list';profiles:{id:string;version:number}[];runs:ManualTestView[]} |
 {ok:true;action:'preview';preview:ManualTestPreview} | {ok:true;action:'submit'|'status'|'cancel';run:ManualTestView}

export interface CloudCommandEvidence {id:string;state:import('./cloudExecution.ts').CloudJobState|'unknown';exitCode?:number}
export type ManualPreset=Pick<ManualTestPreview,'version'> & {id:string}
export interface TestProjectInfo {grantError?:boolean;enabled:boolean;nodeId?:string;revision?:number;presets:ManualPreset[];orphans:Pick<CloudTestEvidence,'id'|'state'|'at'>[]}
export interface CloudReceiptLink {projectId:string;nodeId:string;run:CloudTestEvidence}
export interface ConversationEvidence {canSubmit?:boolean;presets?:ManualPreset[];tests:CloudTestEvidence[];commands:CloudCommandEvidence[]}

/** Read-only evidence. No RPC endpoint, credentials, commands or executable input. */
export interface TapCounts {total:number;passed:number;failed:number;skipped:number;todo:number;cancelled:number;firstFailure?:string}
export interface CloudTestEvidence {
 id:string;planId:string;stepId:string;presetId:string;head:string;snapshotDigest:string;at:number
 retention?:'log-expired'|'summary-expired';excerpt?:string;
 state:ManualTestState|'unknown'|'stop-unconfirmed';exitCode?:number;tap?:TapCounts;truncated?:boolean
}
