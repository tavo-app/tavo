import type {TaskCost} from '../runtime/resourceLedger.ts'
import type {SymbolGraphResult} from '../../shared/symbolGraph.ts'
import type {CodeGraphResult} from '../../shared/codeGraph.ts'
import {runOneShotWorker,type WorkerLike,type ManagedRun} from '../runtime/oneShotWorker.ts'

/** 模块级扫描（analyzeProject）经任务准入，同符号索引一条路；windowId 为 null = MCP 工具（合并预检 / 波及分析）发起的。 */
export function analyzeModulesManaged(opts:{
 root:string;lang:string;windowId:number|null;projectId:string|null;cost:TaskCost
 createWorker:(workerData:{root:string;lang:string})=>WorkerLike
 run?:ManagedRun
}):Promise<CodeGraphResult>{
 return runOneShotWorker<CodeGraphResult>({
  idPrefix:'modules',label:'模块依赖扫描',windowId:opts.windowId,projectId:opts.projectId,cost:opts.cost,
  createWorker:()=>opts.createWorker({root:opts.root,lang:opts.lang}),
  pick:m=>m.graph as CodeGraphResult|undefined,
  run:opts.run
 })
}

/** 符号索引经窗口归属的任务准入（编排在 runtime/oneShotWorker.ts，与知识库扫描共用）。 */
export function analyzeSymbolsManaged(opts:{
 root:string;windowId:number;projectId:string|null;cost:TaskCost
 createWorker:(workerData:{root:string})=>WorkerLike
 run?:ManagedRun
}):Promise<SymbolGraphResult>{
 return runOneShotWorker<SymbolGraphResult>({
  idPrefix:'symbols',label:'符号索引',windowId:opts.windowId,projectId:opts.projectId,cost:opts.cost,
  createWorker:()=>opts.createWorker({root:opts.root}),
  pick:m=>m.graph as SymbolGraphResult|undefined,
  run:opts.run
 })
}
