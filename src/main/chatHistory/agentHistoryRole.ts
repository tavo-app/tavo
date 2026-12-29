// Application-private, validated archive keys only. The CLI integration owns issuance.
import { app } from 'electron'
import path from 'node:path'
import { migrateHistoryImages } from '../chatImages/chatImages.ts'
import { safeHistoryKey } from './agentHistoryKey.ts'
import { createRoleHistoryStore } from './agentHistoryRoleStore.ts'
import { createArchiveWorker } from './archiveWorkerHost.ts'
import { createArchiveWriter } from './archiveWriter.ts'
const dir=()=>path.join(app.getPath('userData'),'agent-history')
const store=createRoleHistoryStore(dir)
/** 存档名 → 路径；名字不合法 → null */
export const historyFileOf=(key:string):string|null=>{const k=safeHistoryKey(key);return k?path.join(dir(),k+'.json'):null}
/** 自动保存都从这里走（archiveWriter.ts）。主进程里别处要读写同一份存档的，先 settleNow / settled */
export const archiveWriter=createArchiveWriter({
  fileOf:historyFileOf,plan:store.plan,createWorker:()=>createArchiveWorker({name:'chat-archive'}),
  saveNow:(key,meta,turns)=>store.save(key,meta,turns as {seq?:number}[],(all,previous)=>migrateHistoryImages(all,true,previous) as typeof all)
})
/** 等着写的先写完：下面两件要看盘上最新的内容 */
const latest=(key:string):void=>{const f=historyFileOf(key);if(f)archiveWriter.settleNow(f)}
export const readPersonalRoleRestore:typeof store.restore=(key,...rest)=>{latest(key);return store.restore(key,...rest)}
export const writePersonalRoleSnapshot:typeof store.write=(key,...rest)=>{latest(key);return store.write(key,...rest)}
export const forgetPendingPersonalRoleSnapshot=store.forget

export const personalRoleLoadMetadata=store.metadata
export const personalRoleReadFailure=store.readFailure
export const nativeIdRequiresPersonalRoleRestore=store.requiresRestore
export const keyRequiresPersonalRoleRestore=store.requiresHistoryRestore
