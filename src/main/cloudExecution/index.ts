import { app, BrowserWindow } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import { guardDir } from '../fileAccess/fsGuard.ts'
import { guardedHandle } from '../ipcGuard.ts'
import { devRendererUrl } from '../web/navigationGuard.ts'
import { CloudError, cloudMachineReason, type CloudErrorCode, type CloudMachineReason, type CloudNode } from '../../shared/cloudExecution.ts'
import { CloudExecutionService, migrateLegacyCloud } from './service.ts'
import { CloudMachineStore } from './machines.ts'
import { createMachineIpc, provisionInputFrom } from './machinesIpc.ts'
import { ManualTestRuns } from './manualTests.ts'
import { manualTestProfiles } from './testProfiles.ts'
import { createCloudTestSnapshot } from './testScope.ts'
import { createCloudSnapshot } from './snapshot.ts'
import { sshCloudRpc } from './transport.ts'
import { createCloudRpc } from './rpc.ts'
import { provisionScript } from './provisionScript.ts'
import { registerMachineSetup } from './setupIpc.ts'
import { setCloudSshDir } from './sshDirect.ts'
import { provisionPush } from './provisionPush.ts'
import { createTaskBase } from './taskBase.ts'
import { RemoteTaskService, remoteTaskNotice } from './remoteTasks.ts'
import { createTaskIpc } from './tasksIpc.ts'
import type { RemoteTask } from '../../shared/cloudTasks.ts'
import { runManagedTask } from '../runtime/sessionStartup.ts'
import { randomUUID } from 'node:crypto'
import { tm } from '../../shared/i18n/current.ts'
import { firstRunChosen } from '../firstRunAdmission.ts'
import { getPrefs } from '../prefs'

let service: CloudExecutionService | undefined
const remoteRpc = createCloudRpc({ ssh: sshCloudRpc })
const managedRpc = (node:CloudNode, body:Record<string,unknown>, requestedSignal?:AbortSignal, beforeSend?:()=>Promise<void>):Promise<unknown> => runManagedTask({ id: 'cloud-rpc:' + randomUUID(), windowId: null, projectId: null,
      name: tm('cloud.title'), interactive: true, cost: { cpu: 1, memoryBytes: 64 * 1024 ** 2 },
      start: async signal => { const result = (async()=>{
        const combined=requestedSignal?AbortSignal.any([signal,requestedSignal]):signal
        if(beforeSend)await beforeSend() // Scheduler admission can be delayed: recheck immediately before handing bytes to SSH.
        return remoteRpc(node,body,combined)
      })(); return { result, completed: result.then(() => {}, () => {}) } } })
function evidenceChanged():void{
  for(const w of BrowserWindow.getAllWindows())try{if(!w.isDestroyed()&&!w.webContents.isDestroyed())w.webContents.send('agentChat:cloudEvidenceChanged')}catch{/* closing window; the persisted ledger remains authoritative */}
}
// A receipt is already durable. Notifications are best effort and may not disclose
// the project, path, log or failure text on the lock screen. Only a user click navigates.
const deferredReceipts=new Set<string>()
async function notifyReceipt(id:string){
  if(getPrefs().focusMode){deferredReceipts.add(id);return}
  try{
    const {Notification,webContents}=await import('electron')
    if(!Notification.isSupported())return
    const n=new Notification({title:tm('cloud.evidence.test'),body:tm('cloud.manual.notification')})
    n.on('click',()=>{void(async()=>{
      const target=manualCloudTests().notificationTarget(id)
      if(!target)return
      const {loadProjects}=await import('../projects/projects')
      const project=loadProjects().find(p=>{try{return fs.realpathSync(p.path)===target.root}catch{return false}})
      if(!project)return
      const {planCardNodeClaim}=await import('../agentChat/session.ts')
      const claim=planCardNodeClaim(target.nodeId)
      const w=claim?BrowserWindow.fromWebContents(webContents.fromId(claim.senderId)!):(await import('../island/island')).mainWindow()
      if(!w||w.isDestroyed()||w.webContents.isDestroyed())return
      const u=new URL(w.webContents.getURL()),dev=devRendererUrl(process.env,app.isPackaged)
      const own=u.protocol==='file:'?path.resolve(fileURLToPath(u))===path.resolve(__dirname,'../renderer/index.html'):
        !!dev&&u.origin===new URL(dev).origin&&['/','/index.html'].includes(u.pathname)
      if(!own)return
      w.show();w.focus();w.webContents.send('cloudExecution:receiptClick',{projectId:project.id,nodeId:target.nodeId,run:target.run})
    })().catch(()=>{})});n.show()
  }catch{/* the original receipt remains available in the workbench */}
}
let tests:ManualTestRuns|undefined
export function manualCloudTests():ManualTestRuns {
  const dir=app.getPath('userData')
  return tests ??= new ManualTestRuns({dir, changed:evidenceChanged,finished:id=>{void notifyReceipt(id)}, rpc:(node,body,check)=>managedRpc(node,body,undefined,async()=>{
      if(!firstRunChosen(getPrefs()))throw new CloudError('policy')
      await check?.()
    }), view:root=>cloudExecution().view(root),
    profiles:n=>cloudExecution().manualEnabled(n)?manualTestProfiles(dir,n):[], snapshot:createCloudTestSnapshot})
}
export function cloudExecution(): CloudExecutionService {
  if (service) return service
  const dataDir = app.getPath('userData'), store = new CloudMachineStore({ dataDir })
  // 旧的按项目节点（cloud-execution.json）只在这里并进机器库一次；服务本身不再读写那个文件。
  try { migrateLegacyCloud(dataDir, store) } catch { /* 迁移失败旧文件原样留着，下次启动再试；机器库照常可用 */ }
  return service = new CloudExecutionService({ dataDir, store, evidenceChanged,
    project: value => { const guarded = guardDir(value); if (!guarded.ok) throw new CloudError('policy'); return guarded.path },
    rpc: managedRpc, push: provisionPush,
    snapshot: createCloudSnapshot })
}
/** 机器库：服务手里那一份（不另建第二个 store）。 */
export function cloudMachines(): CloudMachineStore { return cloudExecution().store }
export function cloudErrorCode(error: unknown): CloudErrorCode { return error instanceof CloudError ? error.code : 'configuration' }
/** 机器专用的被拒原因（终审 I1 / M2）：有就给一句当前语言的说明，没有返回 undefined。 */
export function cloudMachineReasonText(error: unknown): { reason: CloudMachineReason, text: string } | undefined {
  const reason = cloudMachineReason(error)
  return reason ? { reason, text: tm(`cloud.machineError.${reason}`) } : undefined
}
function changed(): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('cloudExecution:changed')
}
/** 机器库任何改动：新事件 + 旧事件（旧开关还听后者）。 */
function machinesChanged(): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) { w.webContents.send('cloudMachines:changed'); w.webContents.send('cloudExecution:changed') }
}
/** 随包的 runner.py 与远程 AI 子任务的伴随文件（一样由脚本以账号身份放到旁边）。 */
function runnerSources(): { runnerSource: string; runnerTasksSource: string } {
  const base = path.join(app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'resources'), 'cloud-runner')
  return { runnerSource: fs.readFileSync(path.join(base, 'runner.py'), 'utf8'), runnerTasksSource: fs.readFileSync(path.join(base, 'runner_tasks.py'), 'utf8') }
}
let machineIpc: ReturnType<typeof createMachineIpc> | undefined
function machinesIpc(): ReturnType<typeof createMachineIpc> {
  return machineIpc ??= createMachineIpc({
    store: cloudMachines(),
    disableMachine: id => cloudExecution().disableMachine(id),
    hasPending: id => cloudExecution().hasPendingOnMachine(id),
    hasRunningTasks: id => remoteTasks().hasRunningOnMachine(id),
    abandonTasks: id => remoteTasks().abandonOnMachine(id),
    project: value => { const guarded = guardDir(value); if (!guarded.ok) throw new CloudError('policy'); return fs.realpathSync(guarded.path) },
    rpc: (node, body) => managedRpc(node, body),
    changed: machinesChanged,
  })
}
/** The model only sees a finished job if it calls execution_status again on a later turn (see the quick-poll
 *  window in service.ts); without this, the user has no way to know a long cloud command finished unless
 *  they reopen the app and ask. Click focuses a window; it does not try to navigate to the conversation —
 *  the service has no mapping from a native thread id back to what's on screen. Best-effort: one tick's
 *  failure (RPC down, Notification unsupported) never breaks the next. */
/** 专注模式期间已被 pollPendingJobs 取走、还没通知的完成任务：poll 取一次就没了，不留着的话关掉专注后这批通知就永久丢了 */
let heldFinished: Awaited<ReturnType<CloudExecutionService['pollPendingJobs']>> = []
async function notifyFinishedJobs(): Promise<void> {
  let fresh: Awaited<ReturnType<CloudExecutionService['pollPendingJobs']>>
  try { fresh = await cloudExecution().pollPendingJobs() } catch { return }
  const finished = [...heldFinished, ...fresh]
  if (finished.length === 0) return
  if (getPrefs().focusMode) { heldFinished = finished; return } // 专注模式：先不弹，记着；关掉专注后下一个 tick 补发
  heldFinished = []
  try {
    const { Notification, BrowserWindow: BW } = await import('electron')
    if (!Notification.isSupported()) return
    for (const job of finished) {
      const n = new Notification({ title: tm('cloud.notify.doneTitle'), body: tm('cloud.notify.doneBody', { project: job.node.project }) })
      n.on('click', () => { const w = BW.getAllWindows().find(x => !x.isDestroyed()); if (w) { w.show(); w.focus() } })
      n.show()
    }
  } catch { /* 通知失败不影响已经记下的任务结果，下次核对仍能看到 */ }
}
const CLOUD_NOTIFY_TICK_MS = 20_000
let notifyTimer: NodeJS.Timeout | undefined

let remoteTaskService: RemoteTaskService | undefined
/** 远程 AI 子任务服务（第二期）：和隔离命令共用机器库、冻结轮与 RPC 通道；账本在 userData/cloud-remote-tasks.json。 */
export function remoteTasks(): RemoteTaskService {
  return remoteTaskService ??= new RemoteTaskService({ dataDir: app.getPath('userData'), store: cloudMachines(), turns: cloudExecution(),
    rpc: (node, body, signal) => managedRpc(node, body, signal), push: provisionPush, taskBase: createTaskBase })
}
let taskIpc: ReturnType<typeof createTaskIpc> | undefined
function tasksIpc(): ReturnType<typeof createTaskIpc> {
  return taskIpc ??= createTaskIpc({
    service: remoteTasks(), store: cloudMachines(),
    project: value => { const guarded = guardDir(value); if (!guarded.ok) throw new CloudError('policy'); return fs.realpathSync(guarded.path) },
  })
}
/** 子任务账本任何改动：推任务视图（带 tail 那几行，不带日志全文）。 */
function tasksChanged(tasks: RemoteTask[]): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('cloudTasks:changed', tasks)
}
let tasksSubscribed = false
/** 有在跑的子任务时 5 秒查一次，否则跟第一期一样 20 秒。 */
const REMOTE_TASK_TICK_MS = 5_000
/** 专注模式期间刚结束、还没通知的子任务（同 heldFinished：poll 只报一次，不留着就永久丢了）。 */
let heldTasks: RemoteTask[] = []
async function notifyFinishedTasks(): Promise<void> {
  let fresh: RemoteTask[]
  try { fresh = await remoteTasks().poll() } catch { return }
  const finished = [...heldTasks, ...fresh]
  if (finished.length === 0) return
  if (getPrefs().focusMode) { heldTasks = finished; return }
  heldTasks = []
  try {
    const { Notification, BrowserWindow: BW } = await import('electron')
    if (!Notification.isSupported()) return
    for (const task of finished) {
      // 正文只带机器名：不带项目、标题、日志（锁屏可见）
      const { title, body } = remoteTaskNotice(cloudMachines(), task)
      const n = new Notification({ title, body })
      n.on('click', () => { const w = BW.getAllWindows().find(x => !x.isDestroyed()); if (w) { w.show(); w.focus() } })
      n.show()
    }
  } catch { /* 通知失败不影响账本里已记下的结论 */ }
}
let taskTimer: NodeJS.Timeout | undefined
function scheduleTaskPoll(): void {
  let running = false
  try { running = remoteTasks().hasRunning() } catch { /* 账本读不了：按慢节奏 */ }
  taskTimer = setTimeout(() => { void notifyFinishedTasks().finally(scheduleTaskPoll) }, running ? REMOTE_TASK_TICK_MS : CLOUD_NOTIFY_TICK_MS)
  taskTimer.unref()
}
export function registerCloudExecutionHandlers(): void {
  setCloudSshDir(path.join(app.getPath('userData'), 'cloud-ssh')) // 要早于任何一次直连（含启动 1 秒后的核对）
  if (!notifyTimer) {
    const recover=()=>{if(firstRunChosen(getPrefs()))void manualCloudTests().reconcilePending().catch(()=>{})}
    setTimeout(recover,1000).unref()
    if (!taskTimer) scheduleTaskPoll()
    notifyTimer=setInterval(()=>{if(!getPrefs().focusMode)for(const id of deferredReceipts){deferredReceipts.delete(id);void notifyReceipt(id)}recover(); void notifyFinishedJobs()},CLOUD_NOTIFY_TICK_MS)
  }
  // Fixed userData files are app-owned, not arbitrary renderer-supplied write paths.
  guardedHandle('cloudExecution:setManualEnabled',async(_e,v:{id?:string;nodeId?:string;revision?:number;on?:boolean})=>{
    try{
      if(!v||typeof v.id!=='string'||typeof v.on!=='boolean')return false
      const project=(await import('../projects/projects')).loadProjects().find(p=>p.id===v.id)
      if(!project)return false
      const service=cloudExecution(),view=service.view(project.path),n=view.node
      if(!n||n.id!==v.nodeId||n.revision!==v.revision||v.on&&(!view.ready||!manualTestProfiles(app.getPath('userData'),n).length))return false
      service.setManualEnabled(n,v.on);changed();return true
    }catch{return false}
  })
  guardedHandle('cloudExecution:testProject',async(_e,id:unknown)=>{
    if(typeof id!=='string')return null
    try{
      const project=(await import('../projects/projects')).loadProjects().find(p=>p.id===id)
      if(!project)return null
      const dir=guardDir(project.path);if(!dir.ok)return null
      const root=fs.realpathSync(dir.path),file=path.join(app.getPath('userData'),'canvas.json')
      let orphans:ReturnType<ManualTestRuns['orphanIndex']>=[]
      // Fail closed on missing/corrupt canvas. Only minimal orphan IDs/states are
      // project-visible. No cross-conversation logs, commands or recovery controls.
      try{const stat=fs.lstatSync(file);if(stat.isFile()&&stat.size<=8*1024*1024){
        const canvas=JSON.parse(fs.readFileSync(file,'utf8'))
        if(Array.isArray(canvas.frames)&&canvas.frames.every((f:{nodes?:unknown[]})=>Array.isArray(f.nodes)))
          orphans=manualCloudTests().orphanIndex(root,new Set<string>(canvas.frames.flatMap((f:{nodes:{id:string}[]})=>f.nodes.map(n=>n.id))))
      }}catch{}
      const service=cloudExecution(),view=service.view(root),n=view.node
      let grantError=false,presets:{id:string;version:number}[]=[]
      try{if(n&&view.ready)presets=manualTestProfiles(app.getPath('userData'),n).map(({id,version})=>({id,version}))}
      catch{grantError=true} // A broken private grant must not hide project-local orphan receipts.
      return {enabled:!!n&&view.ready&&service.manualEnabled(n),nodeId:n?.id,revision:n?.revision,presets,grantError,orphans}
    }catch{return null}
  })
  // 机器库（window.api.cloudMachines）：处理体在 machinesIpc.ts，这里只挂通道。
  guardedHandle('cloudMachines:list', () => machinesIpc().list())
  guardedHandle('cloudMachines:save', (_e, input: unknown, id?: unknown) => machinesIpc().save(input, id))
  guardedHandle('cloudMachines:probe', (_e, id: unknown) => machinesIpc().probe(id))
  guardedHandle('cloudMachines:setDisabled', (_e, id: unknown, on: unknown) => machinesIpc().setDisabled(id, on))
  guardedHandle('cloudMachines:setAi', (_e, id: unknown, patch: unknown) => machinesIpc().setAi(id, patch))
  guardedHandle('cloudMachines:remove', (_e, id: unknown, opts?: unknown) => machinesIpc().remove(id, opts))
  guardedHandle('cloudMachines:setProject', (_e, id: unknown, root: unknown, repo: unknown) => machinesIpc().setProject(id, root, repo))
  // 远程 AI 子任务（window.api.cloudTasks）：处理体在 tasksIpc.ts，入参只有 taskId，路径一律从账本与机器档案取。
  if (!tasksSubscribed) { tasksSubscribed = true; try { remoteTasks().onChange(tasksChanged) } catch { tasksSubscribed = false } }
  guardedHandle('cloudTasks:list', () => tasksIpc().list())
  guardedHandle('cloudTasks:log', (_e, taskId: unknown, offset: unknown) => tasksIpc().log(taskId, offset))
  guardedHandle('cloudTasks:cancel', (_e, taskId: unknown) => tasksIpc().cancel(taskId))
  guardedHandle('cloudTasks:fetch', (_e, taskId: unknown) => tasksIpc().fetch(taskId))
  guardedHandle('cloudTasks:pull', (_e, taskId: unknown) => tasksIpc().pull(taskId))
  guardedHandle('cloudTasks:discard', (_e, taskId: unknown) => tasksIpc().discard(taskId))
  registerMachineSetup({ store: cloudMachines(), rpc: (node, body) => managedRpc(node, body), machinesChanged, runnerSources })
  // 「高级」：只生成文本，用户自己拿去跑。应用代跑的那条在 setupIpc.ts（用户点了「同意并安装」才跑）。
  guardedHandle('cloudMachines:provisionScript', (_event, input: unknown): { ok: true; script: string } | { ok: false; error: CloudErrorCode } => {
    try {
      const { runnerSource, runnerTasksSource } = runnerSources()
      return { ok: true, script: provisionScript({ ...provisionInputFrom(input, runnerSource, id => cloudMachines().get(id)), runnerTasksSource }) }
    } catch (error) { return { ok: false, error: cloudErrorCode(error) } }
  })
}
