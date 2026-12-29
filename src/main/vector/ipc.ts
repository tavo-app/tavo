/** Advanced vector editor (Graphite engine in an owned guest). No general guest API.
 *  Production (2026-12-14): any registered project, engine pack downloaded on explicit confirm from the fixed
 *  eas.biily.top/deps/ pin. An unpackaged EAS_VERIFY=1 instance with a literal loopback fixture keeps the old
 *  verification modes (fixture project folder + pinned test packs) — see `vectorMode` in deps.ts. */
import { app, net, session, webContents, BrowserWindow, dialog, nativeImage, type Session, type WebContents, type WebPreferences } from 'electron'
import os from 'node:os'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { lstat, realpath } from 'node:fs/promises'
import { loadProjects } from '../projects/projects.ts'
import { guardedHandle } from '../ipcGuard.ts'
import { declarePrivilegedScheme } from '../privilegedSchemes.ts'
import { sealSession } from '../web/localPageSession.ts'
import { guardDir, guardPath } from '../fileAccess/fsGuard.ts'
import { hardenSessionPermissions } from '../web/webPermissions.ts'
import { createVectorDocuments, type Guard, type VectorRootIdentity } from './documents.ts'
import { boundedArtifact, canAttachVector, makeSaveState, vectorVerificationFolder } from './sessionCore.ts'
import type { VectorAsset } from './bundle.ts'
import { createVectorDeps, vectorMode } from './deps.ts'
import verificationPack from './verificationPack.json'
import nativePack from './verificationNativePack.json'
import productionPack from './productionPack.json'
import { VIEWER_DEPS_ORIGIN } from '../../shared/viewerDeps.ts'
import {createOwnedVectorCloseRequests} from './shellLifecycle.ts'
import { createNativeGateway, NativeWorkspaceMissingError } from './nativeGateway.ts'
import { createNativeTransport } from './nativeTransport.ts'
import { createVectorWorkspaceIndex } from './workspace.ts'
import {createNativeInputs} from './nativeInputs.ts'
import {createNativeOutputs} from './nativeOutputs.ts'
import {NATIVE_SAVE_INPUT_WAIT_MS,nativeQueuedSaveCommand,nativeSaveScope,nativeWorkspaceSaveTargets,waitForOwnedNativeSaveWindow} from './requestCore.ts'
import {readSelectedVectorInput,validateVectorInput,vectorInputExtensions,type VectorInput} from './inputFiles.ts'
import {applicationHome} from '../appHome.ts'
import {currentLang} from '../i18n.ts'
import {tm} from '../../shared/i18n/current.ts'
import type { VectorPackStatus, VectorPullResult } from '../../shared/vectorDownload.ts'
import { VECTOR_ENTRY, VECTOR_GESTURE_PROFILE_NAME, VECTOR_GESTURE_PROFILE_TEXT, VECTOR_RECOVERY_PROFILE_NAME, VECTOR_RECOVERY_PROFILE_TEXT, VECTOR_TOOLS, type VectorFailureCode, type VectorFormat, type VectorRevision, type VectorResult, type VectorOpen, type VectorSessionView, type VectorStatus, type VectorWorkspaceSave } from '../../shared/vectorEditor.ts'

// Fixed at startup: the scheme below must be declared before ready, and a running instance never changes mode.
const mode = vectorMode(app.isPackaged, process.env.EAS_VERIFY, process.env.EAS_VERIFY_VECTOR_BASE, process.env.EAS_VERIFY_VECTOR_NATIVE)
const enabled = () => true
const nativeEnabled = () => mode.kind === 'production' || mode.native
// 编辑器 webview 的临时分区（不带 persist:，每次随机，不落盘）；正式开放后不再叫 verify-
const prefix = 'vector-editor-'
if (enabled()) declarePrivilegedScheme({
  scheme: 'easvector', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
})
const csp = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self'; font-src 'self' blob: data:; img-src 'self' blob: data:; worker-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
const ok = <T>(value: T): VectorResult<T> => ({ ok: true, value })
const no = (code: VectorFailureCode = 'unavailable') => ({ ok: false as const, code })
const idPattern = /^[a-zA-Z0-9_-]{1,120}$/
type Ticket = { id: string; format: VectorFormat; signal: AbortSignal; claimed: boolean; result?: VectorRevision; error?: 'disk' | 'engine' }
type Rec = {
  id: string; owner: number; partition: string; claimed: boolean; closed: boolean;
  session: Session; guest?: WebContents; root: string; rootIdentity: VectorRootIdentity; projectId: string; nodeId: string; documentId: string;
  store: ReturnType<typeof createVectorDocuments>; initial?: Buffer; active?: Ticket;
  native?: {gateway:Awaited<ReturnType<typeof createNativeGateway>>;transport:ReturnType<typeof createNativeTransport>;inputs:ReturnType<typeof createNativeInputs>;outputs:ReturnType<typeof createNativeOutputs>; recoveryEnabled:boolean; restoring:boolean};
  started: boolean; protocolReady?: boolean; state: ReturnType<typeof makeSaveState>
}
const records = new Map<string, Rec>()
const partitions = new Map<string, Rec>()
const vectorSessions = new WeakSet<Session>()
const workspaceSaves=new WeakMap<Rec,'waiting'|'saving'>()
const nativeOperationsBusy=(rec:Rec)=>!!(rec.native?.restoring||rec.native?.gateway.busy()||rec.native?.inputs.busy()||rec.native?.outputs.busy())
const nativeBusy=(rec:Rec)=>workspaceSaves.has(rec)||nativeOperationsBusy(rec)
// Presentation is a closed enum sent only to the already-owned native guest.
const nativeStatusCommand=(theme?:unknown)=>{
  const appearance=theme==='dark'||theme==='light'?`window.vectorSmoke.setTheme?.(${JSON.stringify(theme)});`:''
  return `window.vectorSmoke.setLanguage(${JSON.stringify(currentLang())});${appearance}window.vectorSmoke.status()`
}
const closeRequests=createOwnedVectorCloseRequests({send:(owner,message)=>{
  const target=webContents.fromId(owner)
  if(!target||target.isDestroyed())throw Error('owner unavailable')
  target.send('vector:closeRequest',message)
}})
const ownerClosing=new Map<number,Promise<boolean>>()
let quitAdmissionClosed=false

/** Must be called BEFORE the caller kills PTYs, freezes ledgers, or grants window closure. */
export function requestVectorOwnerClose(owner:WebContents):Promise<boolean> {
  const current=ownerClosing.get(owner.id)
  if(current)return current
  const run=(async()=>{
    for(let attempt=0;attempt<32;attempt++){
      const rec=[...records.values()].find(r=>r.owner===owner.id&&r.native&&!r.closed)
      if(!rec)return true
      if(owner.isDestroyed())return false
      try{
        const until=Date.now()+30000
        while(nativeBusy(rec)&&Date.now()<until&&!owner.isDestroyed())await new Promise(r=>setTimeout(r,50))
        if(rec.closed)continue
        if(nativeBusy(rec)||owner.isDestroyed())return false
        let timer:ReturnType<typeof setTimeout>|undefined
        try{if(!rec.started)throw Error('native initialization incomplete');rec.native!.gateway.observe(await Promise.race([command(rec,'window.vectorSmoke.status()'),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('native close snapshot timeout')),3000)})]))}
        catch{rec.native!.gateway.observe(null)}finally{clearTimeout(timer)}
        if(rec.closed)continue
        const snapshot=rec.native!.gateway.snapshot(),unknown=snapshot.error||rec.native!.gateway.pendingRestore()
        const docs=snapshot.documents.filter(d=>unknown||d.dirty)
        if(!await closeRequests.request(owner.id,rec.id,unknown||docs.length>0,docs.map(d=>d.name),unknown))return false
        // A reply alone is not permission to drop a guest: its normal owned close must finish.
        if(records.has(rec.id))return false
      }catch{return false}
    }
    return false
  })()
  ownerClosing.set(owner.id,run)
  void run.finally(()=>{if(ownerClosing.get(owner.id)===run)ownerClosing.delete(owner.id)})
  return run
}
export async function requestAllVectorClose():Promise<boolean> {
  quitAdmissionClosed=true
  let approved=false
  try{
    for(let attempt=0;attempt<32;attempt++){
      const rec=[...records.values()].find(r=>r.native&&!r.closed)
      if(!rec){approved=true;return true}
      const owner=webContents.fromId(rec.owner)
      if(!owner||!await requestVectorOwnerClose(owner))return false
    }
    return false
  }finally{if(!approved)quitAdmissionClosed=false}
}

let downloader: ReturnType<typeof createVectorDeps> | undefined
const senderCleanups = new WeakMap<WebContents, Set<string>>()

/** Production: the registered project's own folder (registry only, never a caller-supplied path).
 *  Fixture: the old reserved verification folder. Both then pass the same guard / realpath / identity checks. */
async function vectorProject(projectId: unknown) {
  if (typeof projectId !== 'string' || !idPattern.test(projectId)) return null
  try {
    const home = await realpath(app.getPath('userData'))
    const project = loadProjects().find(p => p.id === projectId)
    if(!project)return null
    const folder = mode.kind==='production'
      ? (typeof project.path==='string'&&path.isAbsolute(project.path)?{root:project.path,relocated:false}:null)
      : vectorVerificationFolder(home,project,mode.native)
    if(!folder)return null
    const {root,relocated}=folder
    const checked=guardDir(root)
    if(!checked.ok||checked.path!==root||await realpath(root)!==root)return null
    const st=await lstat(root,{bigint:true})
    if(!st.isDirectory()||st.isSymbolicLink())return null
    const rootIdentity={dev:st.dev,ino:st.ino}
    downloader ??= mode.kind==='production'
      ? createVectorDeps({ dir:path.join(home,'vector-deps'), pin:productionPack,
          source:{ kind:'fetch', url:VIEWER_DEPS_ORIGIN+productionPack.file, fetch:(url,init)=>net.fetch(url,init) } })
      : createVectorDeps({ dir:path.join(home,'vector-deps'), port:mode.port, pin:mode.native?nativePack:verificationPack })
    return { root, deps:downloader, rootIdentity, relocated }
  } catch { return null }
}
const keyOf = (owner: number, nodeId: string) => owner + ':' + nodeId
const registeredRoot=(projectId:string,root:string)=>loadProjects().some(p=>p.id===projectId&&p.path===root)
async function sameProjectLocation(rec:Rec) {
  if(rec.closed||!nativeEnabled()||!registeredRoot(rec.projectId,rec.root))return false
  try{
    const st=await lstat(rec.root,{bigint:true})
    return !rec.closed&&registeredRoot(rec.projectId,rec.root)&&st.isDirectory()&&!st.isSymbolicLink()&&
      st.dev===rec.rootIdentity.dev&&st.ino===rec.rootIdentity.ino
  }catch{return false}
}

async function restoreNative(rec:Rec) {
  const native=rec.native
  if(!native||native.restoring)throw Error('native workspace recovery busy')
  native.restoring=true
  try{
    await command(rec,`window.vectorSmoke.setLanguage(${JSON.stringify(currentLang())});window.vectorSmoke.restoreWorkspace().then(() => true)`)
  }finally{native.restoring=false}
}


function documentId(project: string, node: string) {
  const hex = createHash('sha256').update(JSON.stringify([project, node])).digest('hex')
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-8${hex.slice(17,20)}-${hex.slice(20,32)}`
}

const response = (status: number, asset?: VectorAsset): Response => new Response(asset ? new Uint8Array(asset.bytes) : null, {
  status, headers: {
    'Cache-Control': 'no-store', 'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff',
    'X-DNS-Prefetch-Control': 'off', 'Referrer-Policy': 'no-referrer',
    ...(asset ? { 'Content-Type': asset.type, 'Content-Length': String(asset.bytes.length) } : {}),
  },
})

function close(rec: Rec) {
  if (rec.closed) return
  rec.closed = true
  records.delete(rec.id)
  partitions.delete(rec.partition)
  rec.native?.transport.close()
  rec.initial = undefined
  if (rec.protocolReady) rec.session.protocol.unhandle('easvector')
  void rec.session.closeAllConnections().catch(() => {})
  void rec.session.clearStorageData().catch(() => {})
}

export function vectorAttach(owner: number, prefs: WebPreferences, params: Record<string, string>): boolean | null {
  if (!params.src?.startsWith('easvector:') && !params.partition?.startsWith(prefix)) return null
  const rec = partitions.get(params.partition)
  if (!rec || rec.closed || !enabled() || !canAttachVector(rec, owner, params.src, params.partition)) return false
  rec.claimed = true
  prefs.partition = rec.partition
  prefs.session = rec.session
  prefs.webviewTag = false
  prefs.navigateOnDragDrop = false
  return true
}

export function installVectorGuest(wc: WebContents): boolean {
  if (!vectorSessions.has(wc.session)) return false
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  const deny = (e: { preventDefault(): void }) => e.preventDefault()
  wc.on('will-navigate', deny)
  wc.on('will-frame-navigate', deny)
  wc.on('will-redirect', deny)
  return true
}

export function vectorDidAttach(owner: WebContents, guest: WebContents) {
  if (!vectorSessions.has(guest.session)) return
  const rec = [...records.values()].find(v => v.session === guest.session)
  if (!rec || rec.closed || rec.owner !== owner.id || !rec.claimed || rec.guest) {
    guest.close()
    return
  }
  rec.guest = guest
  guest.once('destroyed', () => close(rec))
}

function command(rec: Rec, expr: string): Promise<unknown> {
  const w = rec.guest
  if (!w || w.isDestroyed() || w.getURL() !== VECTOR_ENTRY || rec.closed) return Promise.reject(new Error('engine'))
  return w.executeJavaScript(expr, false)
}

async function sandbox(rec: Rec, bundle: Map<string, VectorAsset>) {
  const sess = rec.session
  hardenSessionPermissions(sess, 'none')
  sess.on('will-download', e => e.preventDefault())
  sess.webRequest.onBeforeRequest(({ url }, cb) => cb({ cancel: !(url.startsWith(VECTOR_ENTRY) || url.startsWith('blob:easvector://verify/') || url.startsWith('data:')) }))
  let wait: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([sealSession(sess), new Promise((_, reject) => { wait = setTimeout(() => reject(new Error('seal timeout')), 3000) })])
  } finally { clearTimeout(wait) }
  if (rec.closed) throw new Error('closed')
  sess.protocol.handle('easvector', async req => {
    if (rec.closed || !rec.claimed || !req.url.startsWith(VECTOR_ENTRY)) return response(404)
    const route = req.url.slice(VECTOR_ENTRY.length)
    if(rec.native&&route.startsWith('native/'))return (await rec.native.transport.handle(req))??response(404)
    if (req.method === 'GET') {
      if (route === 'verification-fixture.graphite' && rec.initial) {
        const bytes = rec.initial
        rec.initial = undefined
        return response(200, { bytes, type: 'application/octet-stream' })
      }
      const file = bundle.get(route || 'index.html')
      return file ? response(200, file) : response(404)
    }
    const op = rec.active
    if (!op || op.claimed || op.signal.aborted || req.method !== 'POST' || route !== 'result/' + op.id) return response(404)
    op.claimed = true
    try {
      const bytes = await boundedArtifact(req, op.signal)
      if (rec.closed || rec.active !== op || op.signal.aborted) return response(410)
      const live = loadProjects().find(p => p.id === rec.projectId)
      if (live?.path !== rec.root) return response(403)
      op.result = await rec.store.write(rec.documentId, op.format, bytes)
      return response(204)
    } catch {
      op.error = 'disk'
      return response(400)
    }
  })
  rec.protocolReady = true
}

export function registerVectorHandlers() {
  guardedHandle('vector:resolveClose',(e,id:unknown,accepted:unknown)=>closeRequests.answer(e.sender.id,id,accepted))
  guardedHandle('vector:packStatus', async (_e, projectId: unknown): Promise<VectorPackStatus> => {
    const ctx = await vectorProject(projectId)
    return ctx ? ctx.deps.status() : { available:false, installed:false, downloading:false, received:0, total:0,
      ...(nativeEnabled()&&typeof projectId==='string'&&loadProjects().some(p=>p.id===projectId)?{locationProblem:true as const}:{}) }
  })
  guardedHandle('vector:download', async (e, projectId: unknown, nodeId: unknown): Promise<VectorPullResult> => {
    const ctx = await vectorProject(projectId)
    const wc = e.sender
    if (!ctx || typeof nodeId !== 'string' || !idPattern.test(nodeId) || wc.isDestroyed()) return {ok:false,code:'unavailable'}
    const key = keyOf(wc.id,nodeId)
    let keys = senderCleanups.get(wc)
    if (!keys) {
      keys = new Set()
      senderCleanups.set(wc,keys)
      const owned = keys
      wc.once('destroyed', () => { for (const next of owned) ctx.deps.cancel(next) })
    }
    // Do not remove the original owner's cleanup while a duplicate call returns busy.
    if (keys.has(key)) return {ok:false,code:'busy'}
    keys.add(key)
    try { return await ctx.deps.download(key) }
    finally { keys.delete(key) }
  })
  guardedHandle('vector:cancelDownload', (e, nodeId: unknown): boolean => {
    if (!enabled() || typeof nodeId !== 'string' || !idPattern.test(nodeId)) return false
    return downloader?.cancel(keyOf(e.sender.id,nodeId)) ?? false
  })
  const find = (owner: number, id: unknown) => {
    const rec = enabled() && typeof id === 'string' ? records.get(id) : undefined
    return rec?.owner === owner && !rec.closed ? rec : undefined
  }

  guardedHandle('vector:open', async (e, input: VectorOpen): Promise<VectorResult<VectorSessionView>> => {
    if (quitAdmissionClosed || ownerClosing.has(e.sender.id) || !enabled() || !input || typeof input.nodeId !== 'string' || !idPattern.test(input.nodeId) || typeof input.projectId !== 'string' || !idPattern.test(input.projectId)) return no()
    const owner = e.sender.id
    if (records.size >= 4 || [...records.values()].some(x => x.projectId === input.projectId && x.nodeId === input.nodeId)) return no('busy')
    let rec: Rec | undefined
    try {
      const ctx = await vectorProject(input.projectId)
      if (!ctx) return no(nativeEnabled()&&loadProjects().some(p=>p.id===input.projectId)?'location':'unavailable')
      const { root, deps, rootIdentity, relocated } = ctx
      // Opening never fetches. Only the confirmed host download command can do that.
      const assets = await deps.assets()
      const recoveryEnabled=nativeEnabled()&&assets.get(VECTOR_RECOVERY_PROFILE_NAME)?.bytes.equals(Buffer.from(VECTOR_RECOVERY_PROFILE_TEXT))===true
      // The original fixture, legacy gate, sandbox, and default pin are unchanged.
      // Only the separately pinned recovery bundle can reopen at the reserved sibling.
      if(relocated&&!recoveryEnabled)return no('location')
      if (!registeredRoot(input.projectId,root))return no('location')
      if (quitAdmissionClosed || ownerClosing.has(e.sender.id) || e.sender.isDestroyed() || records.size >= 4 || [...records.values()].some(x => x.projectId === input.projectId && x.nodeId === input.nodeId)) return no('busy')
      const isRootRegistered=()=>!rec?.closed&&registeredRoot(input.projectId,root)
      const scope=(guard:Guard):Guard=>target=>isRootRegistered()?guard(target):{ok:false}
      const storage={root,rootIdentity,guardDir:scope(guardDir),guardPath:scope(guardPath)}
      const store = createVectorDocuments(storage)
      const id = randomUUID(), partition = prefix + randomUUID()
      const doc = documentId(input.projectId, input.nodeId)
      const sess = session.fromPartition(partition, { cache: false })
      vectorSessions.add(sess)
      rec = { id, partition, owner, claimed: false, closed: false, started: false, session: sess, projectId: input.projectId, nodeId: input.nodeId, documentId: doc, root, rootIdentity, store, state: makeSaveState() }
      records.set(id, rec)
      partitions.set(partition, rec)
      const keep = rec
      e.sender.once('destroyed', () => {closeRequests.cancelOwner(owner);close(keep)})
      if(nativeEnabled()){
        if(input.ref)throw Error('legacy references stay on the legacy verification profile')
        const keep=rec
        const index=createVectorWorkspaceIndex({...storage,workspaceId:doc})
        const isCurrent=()=>!keep.closed&&nativeEnabled()&&isRootRegistered()
        const gateway=await createNativeGateway({documents:store,index,isCurrent,partialRestore:recoveryEnabled,
          requireExisting:relocated||recoveryEnabled&&input.expectWorkspace===true})
        // This asset came from the verified pack manifest, not the guest or an environment unlock.
        const allowGesture=assets.get(VECTOR_GESTURE_PROFILE_NAME)?.bytes.equals(Buffer.from(VECTOR_GESTURE_PROFILE_TEXT))===true
        function mainInputChecks(input:VectorInput):VectorInput{
          const images=[...(input.embeddedRasters??[]),...(['png','jpg','webp'].includes(input.format)?[input.bytes]:[])]
          // Electron nativeImage cannot decode WebP here. The sandbox still must decode all raster formats before input-ready.
          for(const bytes of images)if(bytes.toString('ascii',8,12)!=='WEBP'&&nativeImage.createFromBuffer(bytes).isEmpty())throw Error('corrupt raster input')
          return input
        }
        const inputs=createNativeInputs({snapshot:()=>gateway.snapshot(),isCurrent,canGesture:gateway.gestureReady,
          validateGesture:allowGesture?async(name,bytes)=>mainInputChecks(await validateVectorInput(name,bytes)):undefined,
          choose:async(multiple)=>{
            const win=BrowserWindow.fromWebContents(e.sender)
            if(!win||win.isDestroyed()||!isCurrent())throw Error('native input owner unavailable')
            const picked=await dialog.showOpenDialog(win,{properties:multiple?['openFile','multiSelections']:['openFile'],filters:[{name:tm('vector.inputFilter'),extensions:vectorInputExtensions}]})
            if(!picked.canceled&&!gateway.observe(await command(keep,nativeStatusCommand())))throw Error('native input state unavailable')
            return picked.canceled?null:picked.filePaths
          },
          read:async file=>mainInputChecks(await readSelectedVectorInput(file,{homes:[os.homedir(),applicationHome()],platform:process.platform})),
          copy:(id,file,stillOwned)=>store.copyInput(id,file.name,file.bytes,stillOwned),
        })
        const outputs=createNativeOutputs({snapshot:()=>gateway.snapshot(),isCurrent,
          publish:(intent,bytes,stillOwned)=>store.writeOutput(intent.format,intent.label,bytes,stillOwned),
        })
        const transport=createNativeTransport({gateway,inputs,outputs,allowGesture,refresh:async()=>gateway.observe(await command(keep,nativeStatusCommand()))})
        rec.native={gateway,transport,inputs,outputs,recoveryEnabled,restoring:false}
      }
      if (input.ref) {
        if (input.ref.documentId !== doc) throw new Error('reference')
        rec.initial = await store.read(input.ref as VectorRevision)
      }
      await sandbox(rec, assets)
      if (rec.closed || e.sender.isDestroyed()) throw new Error('closed')
      return ok({ id, partition, entry: VECTOR_ENTRY, ...(rec.native?{profile:'native' as const}:{}) })
    } catch (error) { if (rec) close(rec); return no(error instanceof NativeWorkspaceMissingError?'missingWorkspace':'unavailable') }
  })

  guardedHandle('vector:status', async (e, id: unknown, theme?:unknown): Promise<VectorResult<VectorStatus>> => {
    const rec = find(e.sender.id, id)
    if (!rec) return no()
    try {
      if(rec.native&&!await sameProjectLocation(rec))return ok({ready:false,dirty:true,error:true,locationProblem:true})
      if (rec.guest && !rec.started && await command(rec, 'Boolean(window.vectorSmoke)')) {
        rec.started = true
        if(rec.native){
          try{await restoreNative(rec)}catch(error){if(!rec.native.recoveryEnabled)throw error}
        }else await command(rec,rec.initial ? 'window.vectorSmoke.reopenFixture().then(() => true)' : 'window.vectorSmoke.newDocument("Vector")')
      }
      if(rec.native&&rec.started){
        const current=await command(rec,nativeStatusCommand(theme)) as {ready?:boolean;error?:boolean;documents?:unknown[];recovery?:unknown}
        rec.native.gateway.observe(current)
        await rec.native.gateway.syncWorkspace()
        const snapshot=rec.native.gateway.snapshot()
        const recovery=rec.native.recoveryEnabled&&(current.recovery==='retry'||current.recovery==='reopen')?current.recovery:undefined
        const issue=snapshot.error?undefined:snapshot.documents.find(d=>d.id===snapshot.activeDocumentId)?.resourceIssue
        const save=nativeWorkspaceSaveTargets(snapshot.documents)
        const ready=!snapshot.error&&!issue&&(current.ready===true||!recovery&&Array.isArray(current.documents)&&current.documents.length===0)
        return ok({ready,dirty:snapshot.error||snapshot.documents.some(d=>d.dirty),error:current.error===true||snapshot.error,
          ...(issue&&issue.kind!=='pending'?{resourceIssue:issue}:{}),
          ...(!snapshot.error&&save.blocked?{saveAvailability:save.writable.length?'partial' as const:'blocked' as const}:{}),
          ...(workspaceSaves.get(rec)==='waiting'?{saveWaiting:true as const}:{}),
          ...(recovery?{recovery}:{}),output:rec.native.outputs.latest()})
      }
      if (rec.started) rec.state.observe(await command(rec, 'window.vectorSmoke.status()'))
      const { ready, dirty, error } = rec.state.snapshot()
      return ok({ ready, dirty, error })
    } catch {
      if(rec.native){rec.native.gateway.observe(null);return ok({ready:false,dirty:true,error:true})}
      const dirty = rec.state.snapshot().dirty
      return ok({ ready: false, dirty, error: rec.started })
    }
  })

  guardedHandle('vector:retryRestore',async(e,id:unknown)=>{
    const rec=find(e.sender.id,id)
    if(!rec?.native?.recoveryEnabled||!rec.started)return no()
    if(nativeBusy(rec))return no('busy')
    try{
      const current=await command(rec,nativeStatusCommand()) as {recovery?:unknown}
      if(current.recovery!=='retry'||!await sameProjectLocation(rec))return no()
      await restoreNative(rec)
      return ok(true)
    }catch{return no('engine')}
  })

  guardedHandle('vector:tool', async (e, id: unknown, tool: unknown) => {
    const rec = find(e.sender.id, id)
    const index = VECTOR_TOOLS.findIndex(x => x === tool)
    if (!rec || rec.native || rec.active || !rec.state.snapshot().ready || index < 0) return no()
    try { await command(rec, 'window.vectorSmoke.selectTool(' + index + ')'); return ok(true) }
    catch { return no('engine') }
  })

  guardedHandle('vector:saveWorkspace',async(e,id:unknown,allowPartial:unknown):Promise<VectorResult<VectorWorkspaceSave>>=>{
    const sender=e.sender, owner=sender.id, rec=find(owner,id), native=rec?.native
    if(!rec||!native||!rec.started||native.gateway.pendingRestore())return no()
    if(workspaceSaves.has(rec)||native.restoring)return no('busy')
    // Only a human's Save All during a pending input can wait. No background retry or new authority.
    const inputPending=native.inputs.busy()
    if(!inputPending&&nativeOperationsBusy(rec))return no('busy')
    const current=()=>!sender.isDestroyed()&&find(owner,id)===rec&&rec.native===native&&!native.restoring&&!native.gateway.pendingRestore()
    const until=performance.now()+NATIVE_SAVE_INPUT_WAIT_MS
    const guestDeadline=Date.now()+NATIVE_SAVE_INPUT_WAIT_MS
    const observe=async()=>{
      native.gateway.observe(await command(rec,'window.vectorSmoke.status()'))
      return native.gateway.snapshot()
    }
    workspaceSaves.set(rec,inputPending?'waiting':'saving')
    try{
      if(!await sameProjectLocation(rec))return no('location')
      let before=await observe()
      if(before.error)return no('engine')
      if(inputPending){
        const requested=nativeSaveScope(before.documents)
        const outcome=await waitForOwnedNativeSaveWindow(current,()=>nativeOperationsBusy(rec),{maxWaitMs:until-performance.now()})
        if(outcome!=='ready')return no(outcome)
        if(!await sameProjectLocation(rec))return no('location')
        before=await observe()
        if(before.error)return no('engine')
        if(nativeSaveScope(before.documents)!==requested)return no('saveChanged')
        if(performance.now()>=until)return no('busy')
      }
      if(!current())return no()
      if(nativeOperationsBusy(rec))return no('busy')
      const selected=nativeWorkspaceSaveTargets(before.documents)
      if(selected.blocked&&(allowPartial!==true||!selected.writable.length))return no('dirty')
      workspaceSaves.set(rec,'saving')
      if(selected.writable.length){
        const result=await command(rec,inputPending
          ?nativeQueuedSaveCommand(selected.writable,before.documents,guestDeadline)
          :'window.vectorSmoke.saveDocuments('+JSON.stringify(selected.writable)+')')
        if(result==='saveChanged'||result==='busy')return no(result)
      }
      const after=await observe()
      if(after.error)return no('engine')
      const remaining=nativeWorkspaceSaveTargets(after.documents)
      if(remaining.writable.length)return no('dirty')
      if(remaining.blocked)return allowPartial===true&&selected.writable.length?ok('partial' as const):no('dirty')
      return ok(true as const)
    }catch{return no('disk')}
    finally{workspaceSaves.delete(rec)}
  })

  guardedHandle('vector:capture', async (e, id: unknown, format: unknown): Promise<VectorResult<VectorRevision>> => {
    const rec = find(e.sender.id, id)
    if (!rec || rec.native || (format !== 'native' && format !== 'svg' && format !== 'png')) return no()
    if (rec.active) return no('busy')
    const op: Ticket = { id: randomUUID(), format, claimed: false, signal: AbortSignal.timeout(30_000) }
    rec.active = op
    try {
      rec.state.observe(await command(rec, 'window.vectorSmoke.status()'))
      const { ready, revision } = rec.state.snapshot()
      if (!ready || !revision) return no('engine')
      await command(rec, 'window.vectorSmoke.capture(' + JSON.stringify(format) + ',' + JSON.stringify(op.id) + ')')
      if (!op.result || rec.closed) return no(op.error ?? 'engine')
      rec.state.confirm(revision, format)
      return ok(op.result)
    } catch { return no(op.error ?? 'engine') }
    finally { rec.active = undefined }
  })

  guardedHandle('vector:close', async (e, id: unknown, discard: unknown) => {
    const rec = find(e.sender.id, id)
    if (!rec) return no()
    if (rec.active||nativeBusy(rec)) return no('busy')
    if(rec.native){
      if(discard!==true){try{if(rec.started)rec.native.gateway.observe(await command(rec,'window.vectorSmoke.status()'))}catch{return no('engine')}
        if(rec.native.gateway.snapshot().error)return no('engine')}
      if(nativeBusy(rec))return no('busy')
      if(discard!==true&&rec.native.gateway.snapshot().documents.some(d=>d.dirty))return no('dirty')
      if(discard!==true&&!await rec.native.gateway.syncWorkspace())return no('engine')
      close(rec);return ok(true)
    }
    try { if (rec.started) rec.state.observe(await command(rec, 'window.vectorSmoke.status()')) } catch { /* preserve last known dirty state */ }
    if (rec.active) return no('busy')
    if (discard !== true && rec.state.snapshot().dirty) return no('dirty')
    close(rec)
    return ok(true)
  })
}
