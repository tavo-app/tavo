import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { PluginInfo } from '../../../../shared/types'
import { PluginPanel } from '../plugins/PluginPanel'
import { userPanels } from '../../../../shared/pluginPanelSurface.ts'
import { initialPanelId } from './pluginDrawerGate.ts'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { panelBusy, panelBusyKey, type PanelBusy } from '../plugins/panelBusy.ts'
import { PopExit } from '../../ui/PopExit'

/** A drawer surface, not a canvas node. The existing plugin sandbox owns the iframe. */
export function PluginDrawerPopup({ plugin, onClose, returnFocus }: {
  plugin: PluginInfo
  onClose: () => void
  returnFocus: RefObject<HTMLButtonElement>
}): JSX.Element {
  const tr = useT()
  const ref = useRef<HTMLDialogElement>(null)
  // 隐藏面板（hidden:true，如发布台分屏头条）不给用户挑，也不参与「只有一个就直接开」
  const panels = userPanels(plugin.panels)
  const [panelId, setPanelId] = useState<string | null>(() => initialPanelId(plugin))
  const [size, setSize] = useState({ w: Math.min(panels[0]?.defaultSize.w ?? 900, 1100), h: Math.min(panels[0]?.defaultSize.h ?? 680, 800) })
  const projectId = useStore(s => s.activeProjectId)
  const cwd = useStore(s => s.projects.find(p => p.id === projectId)?.path ?? '')
  const panel = panels.find(p => p.id === panelId)
  // 面板报忙（eas/panel.busy，弹窗的忙碌键按插件认）时关弹窗先确认。模态 dialog 在顶层、宿主确认框被它盖住点不到，所以确认条出在弹窗里
  const [busyAsk, setBusyAsk] = useState<PanelBusy | null>(null)
  const closeBtn = useRef<HTMLButtonElement>(null)
  // 组件还挂着时 dialog 被浏览器原生关掉（见下面 onClose）要同步回父组件；自己卸载时 cleanup 里的 close() 不算
  const alive = useRef(true)
  const requestClose = (): void => {
    const b = panelBusy(panelBusyKey({ pluginId: plugin.id }))
    if (b) setBusyAsk(b)
    else onClose()
  }
  // 收起确认条：焦点先送回 ×。不送的话正聚焦的「取消」被卸掉、焦点落到 <body>，之后的 Esc 绕过 dialog 的 keydown，
  // 变成原生关闭请求——连按时第二次 cancel 不可取消，dialog 会被浏览器关掉而组件还挂着（审查 2026-10-19）
  const dismissAsk = (): void => {
    closeBtn.current?.focus({ preventScroll: true })
    setBusyAsk(null)
  }

  useEffect(() => {
    const dialog = ref.current!
    alive.current = true
    dialog.showModal()
    return () => {
      alive.current = false
      dialog.close()
      queueMicrotask(() => { if (returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true }) })
    }
  }, [returnFocus])

  return createPortal(
    // tabIndex=-1：点弹窗里不能聚焦的文字时焦点留在 dialog 上（不落到 <body>），Esc 仍走下面的 keydown
    <PopExit><dialog ref={ref} className="mk-popup" tabIndex={-1} aria-label={tr('panels.popup.aria', { name: plugin.displayName })}
      style={{ width: `min(${size.w}px, calc(100vw - 32px))`, height: `min(${size.h}px, calc(100vh - 32px))` }}
      onMouseDown={e => {
        if (e.target !== e.currentTarget) return
        const box = e.currentTarget.getBoundingClientRect()
        if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) requestClose()
      }}
      // Esc：确认条开着时只收起确认条（= 取消），否则同点 ×。**在 keydown 上处理并 preventDefault**：
      // 浏览器对模态 dialog 连按两次 Esc（中间没有点击这类用户激活）时第二次的 cancel 不可取消、会直接关掉 dialog，
      // 只靠 onCancel 拦不住；keydown 被取消就不会发出关闭请求。onCancel 留着兜其它关闭请求。
      // 只认 dialog 自己 DOM 里的 Esc：面板 portal 出去的子弹窗（如时间线周报）的合成事件会顺着 React 树冒到这里
      onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape' && !e.defaultPrevented && e.currentTarget.contains(e.target as Node)) { e.preventDefault(); if (busyAsk) dismissAsk(); else requestClose() } }}
      onCancel={e => { e.preventDefault(); if (busyAsk) dismissAsk(); else requestClose() }}
      // 兜底：浏览器仍把 dialog 关了（不可取消的关闭请求），React 状态跟上——卸掉弹窗，别留一个看不见、还在跑的面板
      onClose={() => { if (alive.current) onClose() }}>
      <header className="mk-popup-head"><div><small>{tr('panels.popup.title')}</small><h2>{plugin.displayName}{panel && panels.length > 1 ? ` · ${panel.title}` : ''}</h2></div><button ref={closeBtn} type="button" className="mk-popup-close ui-btn ui-btn--icon" aria-label={tr('panels.popup.close')} onClick={requestClose}>×</button></header>
      {busyAsk && <div className="mk-popup-busy" role="alertdialog" aria-labelledby="mk-popup-busy-msg">
        <p id="mk-popup-busy-msg">{(busyAsk.label ? tr('chat.plug.busyTitle', { name: plugin.displayName, label: busyAsk.label }) : tr('chat.plug.busyTitleBare', { name: plugin.displayName })) + '\n' + tr('chat.plug.busyCloseBody')}</p>
        <div className="mk-popup-busy-acts">
          {/* 默认聚焦「取消」（与宿主 ConfirmDialog 的 danger 规矩一致）：顺手按回车 / 空格不会把正在做的关掉 */}
          <button type="button" className="ui-btn ui-btn--sm" autoFocus onClick={dismissAsk}>{tr('dialogs.cancel')}</button>
          <button type="button" className="ui-btn ui-btn--sm ui-btn--danger-solid" onClick={onClose}>{tr('chat.plug.busyCloseOk')}</button>
        </div>
      </div>}
      {panel ? <div className="mk-popup-content"><PluginPanel key={`${plugin.id}:${panel.id}`} popup onPopupResize={(w,h) => setSize({w,h})} ctx={{ nodeId:'',frameId:'',projectId,cwd,props:{pluginId:plugin.id,panelId:panel.id} }} /></div>
        : <div className="mk-popup-select"><p>{tr('panels.popup.pick')}</p>{panels.map(panel => <button key={panel.id} type="button" onClick={() => { setPanelId(panel.id); setSize({w:panel.defaultSize.w,h:panel.defaultSize.h}) }}>{panel.title}<span>{tr('panels.popup.open')}</span></button>)}</div>}
    </dialog></PopExit>, document.body
  )
}
