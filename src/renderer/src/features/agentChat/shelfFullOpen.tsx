// 工作栏「全屏打开」（2026-11-30 工作栏跟随对话与资产改版 Task 6B；用户：「资产中用户点击资产我希望可以全屏打开」「打开的窗口面板
// 有点小」；拍板 Q2 = 现成预览框全屏打开、按类型分流）。资产行、文件页签、协作文件页、代码档详情都经这一个入口：
//   · 能预览的 → OutputPreviewDialog，一打开就是全屏（`initialFull`）；「在画布打开」由调用方给（资产 = placeConversationAsset 的
//     手动交接），不给就不出这颗钮（协作文件 / 代码档）；
//   · 分流只问 shared/filePreview.ts 的 previewOf（2026-12-01）：PDF 与五种 3D 也进预览框；认不出的 'file' 先读一次看是不是二进制
//     （`fullOpenRoute` 的 'probe'）；previewOf 判成 'none' 的（Office / 压缩包 / 本期不做的 3D）和探出来是二进制的 → 不开空框，
//     面板顶部一条提示（ui/Notice，MotionDisclosure 里滑出）+「在文件夹中显示 / 用系统应用打开」两颗按钮，**什么都不自动打开**
//     （自动拉起访达会抢用户前台；两个系统调用只在按钮的 onClick 里，接线测试钉着）。
// 预览框走原生 showModal（顶层），最大化时槽的 201 盖不住它；框里按下不会经 React 树冒泡去选中 / 最大化对话（PaneView 捕获处理跳过 dialog）。
import { useId, useRef, useState } from 'react'
import type { OutputKind, TurnOutput } from '../../../../shared/turnOutput'
import { fullOpenRoute, probeSaysBinary } from '../../../../shared/conversationShelf'
import { stillHere, type ShelfContext } from '../canvas/placeConversationAsset'
import { useT } from '../../i18n'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { SwapText } from '../../ui/motion/SwapText'
import { Notice } from '../../ui/Notice'
import { OutputPreviewDialog } from './OutputPreviewDialog'

export type FullOpenFile = { path: string; title: string; kind: OutputKind }
/** 「在画布打开」：true = 已放好（框关掉）；一句话 = 没放成，留在框里显示它 */
export type FullOpenLocate = () => Promise<true | string>
export type FullOpen = (f: FullOpenFile, locate?: FullOpenLocate) => void
/** 从哪段对话打开。普通对话给它的地址，由 stillHere 判断还在不在原处；项目 Bot 没有那套地址（也可能在分屏里），自己说还在不在 */
type OpenFrom = ShelfContext | { leafId: string; here: () => boolean }

/** `fold` (Fix round 1, Ruling 25 · m4): the page switched tab or filter — the「预览不了」notice folds (its MotionDisclosure
 *  transition), focus stays where the user put it */
export function useShelfFullOpen(ctx: OpenFrom): { open: FullOpen; layer: JSX.Element | null; fold: () => void } {
  const tr = useT(),
    noteId = useId(),
    seq = useRef(0),
    opener = useRef<HTMLElement | null>(null)
  const [preview, setPreview] = useState<{ output: TurnOutput; locate?: FullOpenLocate } | null>(null),
    [reveal, setReveal] = useState<FullOpenFile | null>(null),
    [shown, show] = useState(false)
  const open: FullOpen = (f, locate) => {
    // The latest click wins (a slow probe of an earlier one is dropped)
    const id = ++seq.current
    if (document.activeElement instanceof HTMLElement) opener.current = document.activeElement
    const go = (binary: boolean | null): void => {
      if (id !== seq.current || !('here' in ctx ? ctx.here() : stillHere(ctx))) return
      const route = fullOpenRoute(f.kind, f.path, binary)
      if (route === 'probe') {
        // The verdict is shared/conversationShelf.ts probeSaysBinary (unit-tested: a character cut by the 2MB read is not binary)
        window.api.fs.readTextFile(f.path).then(
          (r) => go(probeSaysBinary(r)),
          () => go(true)
        )
        return
      }
      if (route === 'reveal') {
        setReveal(f)
        show(true)
        return
      }
      show(false)
      setPreview({ output: { path: f.path, title: f.title, kind: f.kind, at: Date.now() }, locate })
    }
    go(null)
  }
  // × on the notice: focus goes back to what opened it (the notice unmounts after its exit)
  const dismiss = () => {
    const back = opener.current
    show(false)
    if (back?.isConnected) back.focus({ preventScroll: true })
  }
  const layer = (
    <>
      {preview && (
        <OutputPreviewDialog
          output={preview.output}
          leafId={ctx.leafId}
          initialFull
          onLocate={preview.locate ?? null}
          onClose={() => setPreview(null)}
        />
      )}
      <MotionDisclosure open={shown} id={noteId} className="cs-reveal">
        {reveal && (
          <Notice
            tone="info"
            role="status"
            className="cs-reveal-note"
            data-shelf-reveal={reveal.title}
            onDismiss={dismiss}
            dismissLabel={tr('chat.out.close')}
          >
            <strong className="cs-reveal-name">
              <SwapText text={reveal.title} />
            </strong>
            <span>{tr('chat.shelf.noPreview')}</span>
            <span className="cs-reveal-acts">
              <button type="button" className="ui-btn ui-btn--sm" data-reveal-act="folder" onClick={() => void window.api.fs.showInFolder(reveal.path)}>
                {tr('chat.out.reveal')}
              </button>
              <button type="button" className="ui-btn ui-btn--sm" data-reveal-act="system" onClick={() => void window.api.fs.openPath(reveal.path)}>
                {tr('chat.out.openSys')}
              </button>
            </span>
          </Notice>
        )}
      </MotionDisclosure>
    </>
  )
  const fold = () => show(false)
  return { open, layer, fold }
}
