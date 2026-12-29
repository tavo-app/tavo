export type Role = {contract:string;model:string|null;effort:string|null}
export type Manifest=({v:1;handoffContract?:never}|{v:2;handoffContract:string}) & {session:string;revision:string;scope:string;deliverable:string;acceptance:string;roles:Record<'builder'|'inspector',Role>;lang:'en'|'zh';stamp:string}
export function initialize(d:string,m:Manifest):void
export function manifest(d:string):Manifest
export function view(d:string):import('../../src/shared/botRelayProposal.ts').NativeBatchSnapshot
export function transition(d:string,action:string,digest?:string):ReturnType<typeof view>
export function isUnsettledPublication(e:unknown):boolean
export function viewWhenStable(d:string):Promise<ReturnType<typeof view>>
export function transitionWhenStable(d:string,action:string,digest?:string,beforeCommit?:()=>void):Promise<ReturnType<typeof view>>
export function quote(s:string):string
export function hookSettings(command:string):object
export function onHook(d:string,event:object):object
export function readBatchHistoryFacts(d:string):{m:Manifest;phase:import('../../src/shared/botRelayProposal.ts').NativeBatchPhase;acceptedTextSha256?:string}

export function readBatchTranscriptFacts(d:string):{m:Manifest;batch:ReturnType<typeof view>}
