import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLang, useT } from '../../i18n.ts'
import { useStore } from '../../store'
import { VECTOR_OUTPUT_DIR, VECTOR_TOOLS, type VectorFailureCode, type VectorFormat, type VectorRevision, type VectorSessionView, type VectorStatus, type VectorTool } from '../../../../shared/vectorEditor.ts'
import type { VectorPackStatus, VectorPullCode } from '../../../../shared/vectorDownload.ts'
import type { CanvasComponentCtx } from '../canvas/components/registry.tsx'
import { holdVectorDismiss } from './dismissGuard.ts'
import {registerVectorLifetime,type VectorLifetimeOperations} from './lifetimeRegistry.ts'
import './vectorNode.css'

const waiting: VectorStatus = { ready: false, dirty: false, error: false }
const saveFailureNotice = (code: VectorFailureCode) =>
  code === 'busy' ? 'saveWaitBusy' : code === 'saveChanged' ? 'saveChanged' : code === 'location' ? 'location' : 'error'
export function VectorNode({ projectId, nodeId, frameId, props }: CanvasComponentCtx) {
  const t = useT()
  const lang = useLang()
  const setProps = useStore(s => s.setNodeComponentProps)
  const [session, setSession] = useState<VectorSessionView>()
  const [pack, setPack] = useState<VectorPackStatus>()
  const [pullError, setPullError] = useState<VectorPullCode>()
  const [pulling, setPulling] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const pullActive = useRef(false)
  const downloadButton = useRef<HTMLButtonElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState(waiting)
  const [asking, setAsking] = useState(false)
  const [notice, setNotice] = useState<'saved' | 'savedAvailable' | 'exported' | 'error' | 'notAvailable' | 'location' | 'missingWorkspace' | 'saveWaitBusy' | 'saveChanged'>()
  const [tool, setTool] = useState<VectorTool>('select')
  const held = useRef(false)
  const dismiss = useRef<(() => void) | undefined>()
  const releaseDismiss = useRef<(() => void) | undefined>()
  const alive = useRef(true)
  const guest = useRef<HTMLElement | null>(null)
  const slot = useRef<HTMLDivElement | null>(null)
  const launch = useRef<HTMLButtonElement | null>(null)
  const cancel = useRef<HTMLButtonElement | null>(null)
  const closeButton = useRef<HTMLButtonElement | null>(null)
  const revision = props?.vectorRef as VectorRevision | undefined
  const bridge = window.api.vector
  const latestLifetime=useRef<VectorLifetimeOperations>({save:saveFromShell,close:closeFromShell})
  latestLifetime.current={save:saveFromShell,close:closeFromShell}
  useLayoutEffect(()=>{
    if(session?.profile!=='native')return
    return registerVectorLifetime(session.id,{save:()=>latestLifetime.current.save(),close:discard=>latestLifetime.current.close(discard)})
  },[session])
  const showPack = !!pack
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      if (pullActive.current) void bridge.cancelDownload(nodeId).catch(() => {})
    }
  }, [bridge, nodeId])
  useEffect(() => {
    if (pack && !pulling) downloadButton.current?.focus()
  }, [showPack, pulling])
  useEffect(() => {
    if (!pulling || !projectId) return
    let active = true
    const timer = window.setInterval(() => {
      void bridge.packStatus(projectId).then(next => { if (active && pullActive.current) setPack(next) }).catch(() => {})
    }, 250)
    return () => { active = false; window.clearInterval(timer) }
  }, [pulling, projectId, bridge])

  useEffect(() => {
    if (!session || !slot.current) return
    const target = slot.current
    const webview = document.createElement('webview')
    webview.title = t('vector.canvas')
    webview.setAttribute('partition', session.partition)
    webview.setAttribute('src', session.entry)
    guest.current = webview
    target.append(webview)
    let active = true
    const abort = () => { if (active) setStatus({ ...waiting, error: true }) }
    webview.addEventListener('did-fail-load', abort)
    let running = false
    const tick = async () => {
      if (!active || running) return
      running = true
      try {
        // Resolved CSS theme, including OS-driven changes. Do not add it to the guest effect dependencies.
        const theme = session.profile === 'native' ? document.documentElement.dataset.theme === 'light' ? 'light' : 'dark' : undefined
        const r = await bridge.status(session.id, theme)
        if (active && r.ok) setStatus(r.value)
        if (active && !r.ok) setStatus({ ...waiting, error: true })
      } catch { abort() }
      finally { running = false }
    }
    const timer = window.setInterval(() => { void tick() }, 250)
    return () => {
      active = false
      window.clearInterval(timer)
      webview.removeEventListener('did-fail-load', abort)
      webview.remove()
      if (guest.current === webview) guest.current = null
      void bridge.close(session.id, true).catch(() => {})
    }
    // A locale change belongs to the host toolbar, not to the engine lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, bridge])

  useLayoutEffect(() => {
    if(!session)return
    const release=holdVectorDismiss(frameId,nodeId,remove=>{
      if(held.current)return
      dismiss.current=remove
      void exclusive(()=>finish(false))
    })
    releaseDismiss.current=release
    return()=>{release();if(releaseDismiss.current===release)releaseDismiss.current=undefined}
    // Ownership follows the slot, but the guest is kept by its unchanged session effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[frameId,nodeId,session])

  const hasKnownResourceIssue = !!status.resourceIssue
  useEffect(() => {
    // A known issue in the current draft is not a boot failure. Keep tabs and repair controls reachable.
    if (slot.current) slot.current.inert = asking || !!status.locationProblem || (!status.ready && !hasKnownResourceIssue) || !!status.recovery && busy
  }, [asking, status.ready, hasKnownResourceIssue, status.locationProblem, status.recovery, busy, session])
  useEffect(() => { if (asking) cancel.current?.focus() }, [asking])

  async function exclusive(fn: () => Promise<unknown>) {
    if (held.current) return
    held.current = true
    setBusy(true)
    try { await fn() } catch { if (alive.current) setNotice('error') }
    finally { held.current = false; if (alive.current) setBusy(false) }
  }

  async function openEditor() {
    if (!projectId) return
    setStatus(waiting)
    const r = await bridge.open({ projectId, nodeId, ...(revision ? { ref: revision } : {}), expectWorkspace: props?.vectorWorkspace === true, lang })
    if (!r.ok) {
      if (alive.current) setNotice(r.code === 'location' ? 'location' : r.code === 'missingWorkspace' ? 'missingWorkspace' : 'notAvailable')
      return
    }
    if (!alive.current) { await bridge.close(r.value.id, true); return }
    setTool('select')
    setSession(r.value)
  }

  function open() {
    if (!projectId) return
    void exclusive(async () => {
      setNotice(undefined)
      setPullError(undefined)
      const p = await bridge.packStatus(projectId)
      if (!alive.current) return
      if (!p.available) { setNotice(p.locationProblem ? 'location' : 'notAvailable'); return }
      if (!p.installed) { setPack(p); return }
      await openEditor()
    })
  }

  function download() {
    if (!projectId) return
    void exclusive(async () => {
      setPullError(undefined)
      pullActive.current = true
      setPulling(true)
      try {
        const r = await bridge.download(projectId, nodeId)
        if (!alive.current) return
        if (!r.ok) { setPullError(r.code); return }
        setPack(undefined)
        await openEditor()
      } finally {
        pullActive.current = false
        if (alive.current) { setPulling(false); setCancelling(false) }
      }
    })
  }

  function dismissDownload() {
    if (pullActive.current) {
      if (!cancelling) {
        setCancelling(true)
        void bridge.cancelDownload(nodeId).catch(() => {})
      }
      return
    }
    setPack(undefined)
    setPullError(undefined)
    requestAnimationFrame(() => launch.current?.focus())
  }

  async function finish(discard: boolean, prompt=true):Promise<boolean> {
    if (!session) return false
    const r = await bridge.close(session.id, discard)
    if (!r.ok) {
      if ((r.code === 'dirty'||session.profile==='native'&&r.code==='engine')&&prompt) setAsking(true)
      else setNotice('error')
      return false
    }
    setAsking(false)
    setSession(undefined)
    setStatus(waiting)
    releaseDismiss.current?.()
    const remove = dismiss.current
    dismiss.current = undefined
    if (remove) remove()
    else requestAnimationFrame(() => launch.current?.focus())
    return true
  }

  async function saveFromShell():Promise<boolean> {
    if(!session||held.current)return false
    let saved=false
    await exclusive(async()=>{
      setNotice(undefined)
      const result=await bridge.saveWorkspace(session.id)
      saved=result.ok&&result.value===true
      if(saved){setProps(frameId,nodeId,{vectorWorkspace:true});setNotice('saved')}
      else setNotice(result.ok?'error':saveFailureNotice(result.code))
      const current=await bridge.status(session.id)
      if(current.ok)setStatus(current.value)
    })
    return saved
  }
  async function closeFromShell(discard:boolean):Promise<boolean> {
    if(!session||held.current)return false
    let closed=false
    await exclusive(async()=>{
      // A window-close decision supersedes an earlier pending Frame removal.
      dismiss.current=undefined
      setAsking(false)
      closed=await finish(discard,false)
    })
    return closed
  }

  function capture(format: VectorFormat, thenClose = false) {
    if (!session) return
    void exclusive(async () => {
      setNotice(undefined)
      if(session.profile==='native'){
        const result=await bridge.saveWorkspace(session.id,!thenClose&&status.saveAvailability==='partial')
        if(result.ok){
          setProps(frameId,nodeId,{vectorWorkspace:true})
          setNotice(result.value==='partial'?'savedAvailable':'saved')
        } else setNotice(saveFailureNotice(result.code))
        const current=await bridge.status(session.id)
        if(current.ok)setStatus(current.value)
        if(thenClose&&result.ok&&result.value===true)await finish(false)
        return
      }
      const r = await bridge.capture(session.id, format)
      if (!r.ok) { setNotice('error'); return }
      if (format === 'native') setProps(frameId, nodeId, { vectorRef: r.value })
      setNotice(format === 'native' ? 'saved' : 'exported')
      const current = await bridge.status(session.id)
      if (current.ok) setStatus(current.value)
      if (thenClose) await finish(false)
    })
  }

  function retryRestore() {
    if (!session || status.recovery !== 'retry' || status.locationProblem) return
    void exclusive(async () => {
      const result = await bridge.retryRestore(session.id)
      const current = await bridge.status(session.id)
      if (current.ok) setStatus(current.value)
      if (result.ok) { setNotice(undefined); requestAnimationFrame(() => closeButton.current?.focus()) }
      else if (!current.ok) setNotice('error')
    })
  }

  function choose(next: VectorTool) {
    if (!session) return
    void exclusive(async () => {
      const r = await bridge.tool(session.id, next)
      if (r.ok) { setTool(next); guest.current?.focus() }
      else setNotice('error')
    })
  }

  function cancelClose() {
    dismiss.current = undefined
    setAsking(false)
    requestAnimationFrame(() => closeButton.current?.focus())
  }
  const recovery = status.recovery
  const blocked = !!recovery || !!status.locationProblem
  const issue = status.locationProblem ? undefined : status.resourceIssue
  const availability = status.saveAvailability
  const canSave = !blocked && availability !== 'blocked' && (status.ready || !!issue && availability === 'partial')
  const message = status.locationProblem || notice === 'location' ? 'location' : recovery === 'retry' ? 'restorePartial' : recovery === 'reopen' ? 'restoreReopen'
    : status.saveWaiting && busy ? 'saveWaiting' : notice === 'saveWaitBusy' || notice === 'saveChanged' ? notice
    : status.error || notice === 'error' ? 'error' : session && !status.ready ? 'pending'
    : notice === 'savedAvailable' && availability === 'blocked' ? 'savedAvailable' : status.dirty ? 'unsaved' : notice ?? (session ? 'clean' : undefined)
  const statusText = issue ? t(`vector.resource.${issue.kind}`, { item: issue.label }) : message ? t(`vector.${message}`) : ''
  const output = session?.profile === 'native' && !issue && status.output
    ? t(status.output.kind === 'copy' ? 'vector.outputCopy' : 'vector.outputExport', { file: VECTOR_OUTPUT_DIR + '/' + status.output.fileName }) : undefined
  return <div className="vector-poc-node" data-vector-node={nodeId}>
    <div className="vector-poc-bar" onPointerDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
      {!session ? <button type="button" className="ui-btn" ref={launch} onClick={open} disabled={busy || !!pack}>{t(revision || props?.vectorWorkspace ? 'vector.open' : 'vector.new')}</button> : <>
        {session.profile !== 'native' && <div className="vector-poc-group" role="group" aria-label={t('vector.tools')}>
          {VECTOR_TOOLS.map(name => <button type="button" key={name} data-vector-tool={name} className="ui-btn"
            aria-pressed={tool === name} disabled={!status.ready || busy || asking} onClick={() => choose(name)}>{t(`vector.${name}`)}</button>)}
        </div>}
        <div className="vector-poc-group">
          <button type="button" data-vector-action="native" className="ui-btn" disabled={!canSave || busy || asking} onClick={() => capture('native')}>{t(session.profile === 'native' ? (availability ? 'vector.saveAvailable' : 'vector.saveAll') : 'vector.save')}</button>
          {session.profile !== 'native' && <><button type="button" data-vector-action="svg" className="ui-btn" disabled={!status.ready || busy || asking} onClick={() => capture('svg')}>{t('vector.svg')}</button>
          <button type="button" data-vector-action="png" className="ui-btn" disabled={!status.ready || busy || asking} onClick={() => capture('png')}>{t('vector.png')}</button></>}
          {recovery === 'retry' && !status.locationProblem &&
            <button type="button" data-vector-action="retry" className="ui-btn" disabled={busy || asking} onClick={retryRestore}>{t('vector.retryRestore')}</button>}
          <button type="button" data-vector-action="close" className="ui-btn" ref={closeButton} disabled={busy || asking} onClick={() => void exclusive(() => finish(false))}>{t('vector.close')}</button>
        </div>
      </>}
      <span role="status" className="vector-poc-status" data-vector-resource-issue={issue?.kind}>{statusText}</span>
      {output && <span role="status" data-vector-output className="vector-poc-status vector-poc-output" title={output}>{output}</span>}
    </div>
    {pack && !session && <div className="vector-poc-confirm" data-vector-download-gate role="group"
      aria-label={t('vector.download')} onPointerDown={e => e.stopPropagation()} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') dismissDownload() }}>
      <span role="status" data-vector-download-status>
        {pulling ? cancelling ? t('vector.cancelling') : t('vector.downloading', { progress: Math.min(100, Math.floor(pack.received * 100 / (pack.total || 1))) }) : pullError
          ? t(`vector.pull.${pullError}`) : t('vector.downloadPrompt', { size: Math.ceil(pack.total / 1_000_000) })}
      </span>
      {pulling ? <progress aria-label={t('vector.downloadProgress')} value={pack.received} max={pack.total || 1}/> :
        <button type="button" className="ui-btn ui-btn--primary" data-vector-download-confirm ref={downloadButton} disabled={busy} onClick={download}>{t('vector.download')}</button>}
      <button type="button" className="ui-btn" data-vector-download-cancel disabled={cancelling} onClick={dismissDownload}>{t(pulling ? 'vector.cancelDownload' : 'vector.notNow')}</button>
    </div>}
    {asking && <div className="vector-poc-confirm" role="group" aria-label={t(blocked ? 'vector.closeUnknownPrompt' : 'vector.closePrompt')} onPointerDown={e => e.stopPropagation()} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') cancelClose() }}>
      <span>{t(blocked ? 'vector.closeUnknownPrompt' : 'vector.closePrompt')}</span>
      <button type="button" className="ui-btn" disabled={busy || !status.ready || blocked || !!availability} onClick={() => capture('native', true)}>{t('vector.save')}</button>
      <button type="button" className="ui-btn" disabled={busy} onClick={() => void exclusive(() => finish(true))}>{t('vector.discard')}</button>
      <button type="button" className="ui-btn" ref={cancel} disabled={busy} onClick={cancelClose}>{t('vector.cancel')}</button>
    </div>}
    {session && <div className="vector-poc-stage" ref={slot} onPointerDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()} />}
  </div>
}
