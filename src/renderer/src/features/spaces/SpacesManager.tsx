// src/renderer/src/features/spaces/SpacesManager.tsx
// 空间管理页：和设置窗口一样大、一样的左右骨架（cset-overlay / cset-box / cset-sidebar），
// 但是独立的弹窗 —— 空间是工作的组织方式，不是一项偏好，挤进设置的导航里会被埋掉。
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { spaceName } from '../../store/spacesSlice'
import { isDanglingSpaceId, orphanFrameIds, spaceOfProject } from '../../../../shared/spaces.ts'
import { OrganizeView, ProjectTable, SpaceSettings } from './managerParts'
import { useInlineEdit } from '../../ui/useInlineEdit.ts'
import { isImeComposing } from '../../ui/imeEnter.ts'
import { PopExit } from '../../ui/PopExit'

type Sel = { kind: 'organize' } | { kind: 'space'; id: string } | { kind: 'unassigned' }

export function SpacesManager(): JSX.Element | null {
  const tr = useT()
  const open = useStore((s) => s.spacesManagerOpen)
  const setOpen = useStore((s) => s.setSpacesManagerOpen)
  const spaces = useStore((s) => s.spaces)
  const projects = useStore((s) => s.projects)
  const frames = useStore((s) => s.canvas.frames)
  const activeId = useStore((s) => s.canvas.activeSpaceId)
  const [sel, setSel] = useState<Sel>({ kind: 'space', id: activeId })
  const [tab, setTab] = useState<'projects' | 'settings'>('projects')
  const [dragSpace, setDragSpace] = useState<string | null>(null)
  const [dropOn, setDropOn] = useState<string | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    setSel({ kind: 'space', id: useStore.getState().canvas.activeSpaceId })
    setTab('projects')
    // 占用 fullscreenOverlay：画布 / 看板的 Esc、Delete 等快捷键据此让路（同 ReturnedImages 的做法）
    const owner = 'spaces-manager'
    const previous = useStore.getState().fullscreenOverlay === 'live-page' ? null : useStore.getState().fullscreenOverlay
    useStore.getState().setFullscreenOverlay(owner)
    // 焦点移进弹窗，避免 Esc 落进后面的 xterm
    requestAnimationFrame(() => boxRef.current?.focus())
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      const el = e.target as HTMLElement | null
      // 弹窗里的输入框 / 下拉自己处理 Esc（改名框失焦即可），不关弹窗
      if (el?.classList.contains('sp-mgr-name-input')) return // 改名框自己处理 Esc（取消）
      if (el && el !== boxRef.current && boxRef.current?.contains(el) && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) { el.blur(); e.stopPropagation(); e.preventDefault(); return }
      e.stopPropagation()
      e.preventDefault()
      setOpen(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      if (useStore.getState().fullscreenOverlay === owner) useStore.getState().setFullscreenOverlay(previous)
    }
  }, [open, setOpen])

  // 选中的空间被删了 → 落回当前空间
  useEffect(() => {
    if (sel.kind === 'space' && !spaces.some((s) => s.id === sel.id)) setSel({ kind: 'space', id: activeId })
  }, [spaces, sel, activeId])

  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const p of projects) {
      const id = spaceOfProject(p, spaces)
      m.set(id, (m.get(id) ?? 0) + 1)
    }
    return m
  }, [projects, spaces])
  const unassignedN = projects.filter((p) => isDanglingSpaceId(p.spaceId, spaces)).length + orphanFrameIds(frames, projects).length

  if (!open) return null
  const space = sel.kind === 'space' ? spaces.find((s) => s.id === sel.id) : undefined

  const onDropProject = (spaceId: string, e: React.DragEvent): void => {
    e.preventDefault()
    setDropOn(null)
    const raw = e.dataTransfer.getData('application/x-eas-projects')
    if (raw) { void useStore.getState().moveProjectsToSpace(JSON.parse(raw) as string[], spaceId); return }
    if (dragSpace && dragSpace !== spaceId) {
      const from = spaces.findIndex((s) => s.id === dragSpace)
      const to = spaces.findIndex((s) => s.id === spaceId)
      const ids = spaces.map((s) => s.id).filter((id) => id !== dragSpace)
      // 往后拖 → 落在目标之后；往前拖 → 落在目标之前
      ids.splice(ids.indexOf(spaceId) + (from < to ? 1 : 0), 0, dragSpace)
      void useStore.getState().reorderSpaces(ids)
      useStore.getState().showSpaceToast({ text: tr('spaces.mgr.reordered'), actions: [] })
    }
    setDragSpace(null)
  }

  return createPortal(
    <PopExit><div className="cset-overlay" onMouseDown={() => setOpen(false)}>
      <div ref={boxRef} tabIndex={-1} className="cset-box cset-settings sp-mgr" role="dialog" aria-modal="true" aria-label={tr('spaces.mgr.title')} onMouseDown={(e) => e.stopPropagation()}>
        <div className="cset-body">
          <aside className="cset-sidebar">
            <h2 className="sp-mgr-h">{tr('spaces.mgr.title')}</h2>
            <nav className="cset-tabs">
              <button className={`sp-mgr-item${sel.kind === 'organize' ? ' on' : ''}`} onClick={() => setSel({ kind: 'organize' })}>{tr('spaces.mgr.organize')}</button>
              <div className="cset-navgroup">{tr('spaces.mgr.sectionSpaces')}</div>
              {spaces.map((s) => (
                <button
                  key={s.id}
                  draggable
                  onDragStart={(e) => { setDragSpace(s.id); e.dataTransfer.setData('text/plain', s.id) }}
                  onDragOver={(e) => { e.preventDefault(); setDropOn(s.id) }}
                  onDragEnd={() => { setDragSpace(null); setDropOn(null) }}
                  onDragLeave={() => setDropOn((d) => (d === s.id ? null : d))}
                  onDrop={(e) => onDropProject(s.id, e)}
                  className={`sp-mgr-item${sel.kind === 'space' && sel.id === s.id ? ' on' : ''}${dropOn === s.id ? ' drop' : ''}`}
                  onClick={() => { setSel({ kind: 'space', id: s.id }); setTab('projects') }}
                >
                  <i className="sp-swatch" style={{ background: s.color ?? 'var(--t-3)' }} />
                  <span className="sp-mgr-name">{spaceName(s)}</span>
                  {s.id === activeId && <span className="sp-lane-cur">{tr('spaces.current')}</span>}
                  <span className="sp-mgr-n">{counts.get(s.id) ?? 0}</span>
                </button>
              ))}
              <button className="sp-mgr-item sp-mgr-add" onClick={async () => {
                const id = await useStore.getState().createSpace()
                if (id) { setSel({ kind: 'space', id }); setTab('projects') }
              }}>{tr('spaces.list.new')}</button>
              <div className="cset-navgroup">{tr('spaces.mgr.sectionOther')}</div>
              <button className={`sp-mgr-item${sel.kind === 'unassigned' ? ' on' : ''}`} onClick={() => setSel({ kind: 'unassigned' })}>
                <i className="sp-swatch" style={{ background: 'var(--t-3)' }} />
                <span className="sp-mgr-name">{tr('spaces.mgr.unassigned')}</span>
                <span className="sp-mgr-n">{unassignedN}</span>
              </button>
            </nav>
          </aside>
          <main className="sp-mgr-main">
            <header className="sp-mgr-head">
              <div className="cset-crumb">{tr('spaces.mgr.title')}{space ? ' › ' + spaceName(space) : ''}</div>
              <div className="sp-mgr-title">
                {space ? <SpaceNameInput key={space.id} id={space.id} /> : <span className="sp-mgr-title-text">{sel.kind === 'organize' ? tr('spaces.mgr.organizeTitle') : tr('spaces.mgr.unassigned')}</span>}
                {sel.kind === 'organize' && <span className="sp-mgr-sub">{tr('spaces.mgr.organizeHint')}</span>}
                <button className="sp-mgr-close ui-btn ui-btn--icon ui-btn--sm" aria-label={tr('spaces.mgr.close')} onClick={() => setOpen(false)}>✕</button>
              </div>
              {space && (
                <div className="sp-seg sp-mgr-tabs">
                  <button className={tab === 'projects' ? 'on' : ''} onClick={() => setTab('projects')}>{tr('spaces.mgr.tabProjects')}</button>
                  <button className={tab === 'settings' ? 'on' : ''} onClick={() => setTab('settings')}>{tr('spaces.mgr.tabSettings')}</button>
                </div>
              )}
            </header>
            <div className="sp-mgr-body">
              {sel.kind === 'organize' && <OrganizeView />}
              {sel.kind === 'unassigned' && <ProjectTable scope={{ kind: 'unassigned' }} />}
              {space && tab === 'projects' && <ProjectTable scope={{ kind: 'space', id: space.id }} />}
              {space && tab === 'settings' && <SpaceSettings key={space.id} id={space.id} />}
            </div>
            <footer className="sp-mgr-foot">{tr('spaces.mgr.footer')}</footer>
          </main>
        </div>
      </div>
    </div></PopExit>,
    document.body
  )
}

function SpaceNameInput({ id }: { id: string }): JSX.Element {
  const tr = useT()
  const space = useStore((s) => s.spaces.find((x) => x.id === id))!
  const current = spaceName(space)
  const inputRef = useRef<HTMLInputElement>(null)
  const [err, setErr] = useState<string | null>(null)
  // 名字从别处改了（改名成功、别的入口）：输入框没在编辑就跟上。非受控——受控的 value 会把 hook 写回的值再覆盖掉
  useEffect(() => {
    const el = inputRef.current
    if (el && document.activeElement !== el) el.value = current
  }, [current])
  const commit = async (val: string): Promise<void> => {
    const problem = await useStore.getState().renameSpace(id, val)
    if (problem) setErr(tr(problem === 'empty' ? 'spaces.err.empty' : 'spaces.err.duplicate'))
    else useStore.getState().showSpaceToast({ text: tr('spaces.mgr.renamed'), actions: [] })
  }
  // 常驻输入框、失焦即提交（现状）。以前只在回车上判了组字，失焦照样把组字中的拼音存成空间名（评审 #5）
  const edit = useInlineEdit({
    initial: current, // 没改就不写：默认空间的名字是空串，显示名「默认空间」不能被写进去
    persistent: true, // 输入框一直在，每次提交 / 取消之后下一次编辑照常能提交
    max: 40, // 空间名老上限（shared/spaces.ts 的 NAME_MAX），不归「名字 100」管
    onCommit: (val) => void commit(val),
    onCancel: () => {
      setErr(null)
      if (inputRef.current) inputRef.current.value = current // Esc：恢复原值
    }
  })
  return (
    <span className="sp-mgr-name-wrap">
      <i className="sp-swatch sp-swatch-lg" style={{ background: space.color ?? 'var(--t-3)' }} />
      <input
        ref={inputRef}
        className="sp-mgr-name-input"
        defaultValue={current}
        onChange={() => setErr(null)}
        onCompositionStart={edit.onCompositionStart}
        onCompositionEnd={edit.onCompositionEnd}
        onBlur={edit.onBlur}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !isImeComposing(e)) {
            e.stopPropagation() // 别关掉整个空间管理面板
            const input = e.currentTarget
            edit.onKeyDown(e)
            input.blur() // Esc 之后离开输入框（原行为）
            return
          }
          edit.onKeyDown(e)
        }}
      />
      {err && <span className="sp-new-err">{err}</span>}
    </span>
  )
}
