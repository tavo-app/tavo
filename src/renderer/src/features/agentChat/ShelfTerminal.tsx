// 工作栏的「终端」页（2026-12-21）：对话右侧的快捷终端，给临时敲几条命令用。
// 这个组件很薄：终端（xterm、宿主节点、pty）住在 quickTerm.ts 的注册表里，这里只在挂载时把宿主节点接进来、卸载时放回去，
// 外加窄轨下面凸起里的两个动作（清屏、结束并重开，2026-12-28 从标题行挪下来）、写文件夹名的页签与窄轨上的小记号。打开就是 shell 提示符，没有空态页。
// 2026-12-28 起一段对话能开几个：页签条末尾的「+」直接再起一个，页签能关，关掉最后一个面板就收起来。
import { useEffect, useId, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { useStore } from '../../store'
import { useT } from '../../i18n'
import { useOnElement } from '../../ui/effects'
import { RefreshIcon, TrashIcon } from '../../ui/Icons'
import { baseName } from '../../../../shared/baseName.ts'
import { ShelfStripActions } from './ShelfCategories'
import { ShelfTabStrip, panelDomId, tabDomId } from './ShelfTabStrip'
import { addQuickTerm, ensureQuickTerm, quickTerm, useQuickTermMark } from './quickTerm'
import { QUICK_TERM_MAX, termNo } from './quickTermTabs.ts'
import type { TermMark as Mark } from './quickTermMark.ts'
import './shelfTerminal.css'

export { useQuickTermMark }

type Props = {
  /** 对话的键：叶子 id（工作栏、插件页保活用的也是它） */
  convId: string
  /** 起 shell 的目录：这个对话的项目目录 */
  cwd: string
  /** 人此刻就在这一页：面板开着、看得见、停在终端页 */
  active: boolean
  /** 把动作钮放进窄轨下面的凸起（ConversationShelf 的 placeIn(stripHost)） */
  strip: (content: ReactNode) => ReactNode
  /** 面板此刻是不是终端页（退场动画期间也算）：动作钮跟着它显隐 */
  shown: boolean
  /** 最后一个终端也关了：把面板收起来 */
  onEmpty: () => void
}

export function ShelfTerminal({ convId, cwd, active, strip, shown, onEmpty }: Props): JSX.Element {
  const tr = useT(),
    idBase = useId()
  const box = useRef<HTMLDivElement>(null)
  useSyncExternalStore(quickTerm.subscribe, quickTerm.version)
  const ids = quickTerm.of(convId),
    id = quickTerm.currentOf(convId),
    status = id && quickTerm.statusOf(id)
  // 点开「终端」才建、才起 shell；已经有的（工作栏重挂后再点开）还是原来那些。全关掉后面板会收起，下次点开再建
  useLayoutEffect(() => {
    if (active) ensureQuickTerm(convId, cwd)
  }, [active, convId, cwd])
  // 只把正看着的那个接进来，别的停在停放处照跑
  useOnElement(
    box,
    (el) => {
      const screen = id && quickTerm.screenOf(id)
      if (!screen) return
      screen.mount(el)
      return () => screen.unmount(el)
    },
    { key: id ?? '' }
  )
  useEffect(() => {
    if (!id) return
    quickTerm.setViewing(id, active)
    return () => quickTerm.setViewing(id, false)
  }, [id, active])
  // 点开就能敲：焦点还在这个工作栏里（刚点的窄轨钮 / 页签）或哪儿都不在时才拿，不从输入框 / 别的对话手里抢
  useOnElement(
    box,
    (el) => {
      if (!active || !id) return
      const at = document.activeElement
      if (!at || at === document.body || el.closest('.conversation-shelf')?.contains(at)) quickTerm.screenOf(id)?.focus()
    },
    { key: `${active}|${id}`, afterPaint: true }
  )
  const act = (run: (id: string) => void) => () => {
    if (!id) return
    run(id)
    quickTerm.screenOf(id)?.focus()
  }
  const folder = baseName(cwd) || cwd
  const nameOf = (t: string): string => (termNo(t) === 1 ? folder : `${folder} ${termNo(t)}`)
  const close = (t: string): void => {
    const run = (): void => {
      quickTerm.close(t)
      if (!quickTerm.of(convId).length) onEmpty()
    }
    if (quickTerm.markOf(t) !== 'running') return run()
    useStore.getState().requestConfirm({
      message: tr('chat.shelf.termCloseAsk', { name: nameOf(t) }),
      confirmLabel: tr('chat.shelf.termCloseYes'),
      danger: true,
      onConfirm: run
    })
  }
  return (
    <>
      {/* 页签写的是起在哪个文件夹（悬停看全路径），第二个起带号 */}
      <ShelfTabStrip
        name="term"
        label={tr('chat.shelf.term')}
        idBase={idBase}
        selected={id ?? ''}
        onSelect={(t) => quickTerm.select(t)}
        onClose={close}
        tabs={ids.map((t) => ({
          id: t,
          label: nameOf(t),
          closeLabel: tr('chat.dock.close', { name: nameOf(t) }),
          // 几个终端共用一块显示区：没选中的那几个没有自己的面板
          noPanel: t !== id,
          attrs: { 'data-tip': cwd, 'data-shelf-dir': 'term', 'data-term-mark': (t !== id && quickTerm.markOf(t)) || undefined }
        }))}
        add={{
          label: tr('chat.shelf.addTerm'),
          full: ids.length >= QUICK_TERM_MAX ? tr('chat.shelf.addFull', { n: QUICK_TERM_MAX }) : undefined,
          run: () => addQuickTerm(convId, cwd)
        }}
      />
      <div className="cs-pages">
        <div className="cs-pages-body" role="tabpanel" id={panelDomId(idBase, id ?? '')} aria-labelledby={tabDomId(idBase, id ?? '')}>
          <div className="cs-term" data-shelf-term="" data-status={status || undefined}>
            <div className="cs-term-box" ref={box} />
          </div>
        </div>
      </div>
      {strip(
        <ShelfStripActions
          attr="data-shelf-term-act"
          label={tr('chat.shelf.termActions')}
          shown={shown}
          items={[
            { id: 'clear', icon: <TrashIcon size={16} />, label: tr('chat.shelf.termClear'), name: tr('chat.shelf.termClear'), run: act(quickTerm.clear) },
            { id: 'restart', icon: <RefreshIcon size={16} />, label: tr('chat.shelf.termRestartShort'), name: tr('chat.shelf.termRestart'), run: act(quickTerm.restart) }
          ]}
        />
      )}
    </>
  )
}

/** 终端钮（「更多」收着时是「更多」钮）右上角的小记号 */
export function TermMark({ mark }: { mark: Mark }): JSX.Element | null {
  const tr = useT()
  if (mark === 'running')
    return <i className="cs-term-run" role="img" data-shelf-term-mark="running" aria-label={tr('chat.shelf.termRunning')} />
  if (mark === 'done')
    return <i className="cs-dot" role="img" data-shelf-term-mark="done" aria-label={tr('chat.shelf.termDone')} />
  return null
}
