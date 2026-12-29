import { useT } from '../../i18n.ts'
// 抽屉里点开一个文件的默认看法：**灯箱**，不是往画布上落一个节点。
//
// 为什么不落画布：抽屉里的文件（skill 的 SKILL.md、references/*.md）多数是「看一眼、
// 顺手改一句」，落成画布节点等于每看一次就在画布上留一件东西，用户回头还得自己收。
// 灯箱看完即走，画布保持干净。真要留在画布上的，走标题栏的「放到画布」或者直接拖 ——
// 那是显式动作，不该是默认动作。
//
// 内容区**是啥文件就显示什么**（2026-11-17；2026-12-01 起判据换成 shared/filePreview.ts 的 previewOf）：
// 只读那几种（图片 / 视频 / 音频 / 3D / PDF）交给画布文件节点同一个 FilePreview，这里不重做；
// 其余（Markdown / 文本 / 认不出的 / 'none'）交给 CodeView：markdown 排版 / 源码切换 / 编辑 / 保存都是它已经有的能力，
// 二进制它自己会提示。原来这里写死 CodeView，双击一个 .mp4 弹出来的是一片「二进制文件」。
//
// 视觉与进退场**照抄 CanvasTodoBoard 里的 TodoLightbox**（同一个 app 里两个灯箱
// 长得不一样很别扭）。只有尺寸不同：那个装一条待办，这个要装一篇 markdown。
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CodeView } from '../editor/CodeView'
import { CanvasIcon, CloseIcon } from '../../ui/Icons'
import { previewOf, isReadOnlyViewer } from '../../../../shared/filePreview.ts'
import { baseName } from '../../../../shared/baseName.ts'
import { FilePreview } from '../preview/FilePreview'
import { PopExit } from '../../ui/PopExit'

/** 退场动效时长，要跟 canvas.css 里 .flb 的 transition 对上。只有关闭走这段过渡；打开走弹层动效契约（PopExit），从点的地方长出来 */
const EXIT_MS = 200
/** 刚弹出来的这段时间里，点遮罩不关闭。
 *  单击已经能开灯箱了，而用户手上仍是「双击打开文件」的老习惯 —— 第二下会落在
 *  灯箱外的遮罩上（文件树在灯箱右侧），于是开了又被自己关掉。CDP 实测复现。
 *  比双击间隔（系统默认 500ms 上限，实际手速多在 200ms 内）留一点余量。 */
const GUARD_MS = 350

export function FileLightbox({
  filePath,
  onClose,
  readOnly,
  saveVia,
  onSendToCanvas
}: {
  filePath: string
  onClose: () => void
  /** 只读打开：不出编辑按钮、不传 saveVia 也没关系。目前用于"查看正文"——
   *  正文的编辑走专门的 SkillMetaEditModal（改 name/description 用小表单，
   *  不是在这里改整份原始文本），这里只负责看。 */
  readOnly?: boolean
  /** 传给 CodeView 的保存通道（skill 面板走 skillLibrary:writeFile 那条窄口子） */
  saveVia?: (filePath: string, content: string) => Promise<{ ok: boolean; error?: string }>
  /** 出「放到画布」按钮。不传就不出这个按钮 */
  onSendToCanvas?: (filePath: string) => void
}): JSX.Element {
  const tr = useT()
  const [open, setOpen] = useState(true)
  const [dirty, setDirty] = useState(false)
  const closingRef = useRef(false)
  const bornRef = useRef(0)
  if (!bornRef.current) bornRef.current = performance.now()
  // 关闭要读 dirty，而 Esc 监听只想挂一次 —— 用 ref 取当前值，
  // 别把 dirty 塞进依赖里反复装卸监听。
  const dirtyRef = useRef(false)
  dirtyRef.current = dirty

  const close = useCallback((): void => {
    if (closingRef.current) return
    // 改了没保存就点掉 = 白改。不做花哨的挽留，问一句就够。
    if (dirtyRef.current && !window.confirm(tr('canvas.lightbox.unsavedConfirm'))) return
    closingRef.current = true
    setOpen(false)
    window.setTimeout(onClose, EXIT_MS)
  }, [onClose, tr])

  useEffect(() => {
    const h = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      // CodeView 的右键菜单也吃 Esc，但它挂在 capture 阶段、先跑一步；
      // 走到这里说明那边没消费，这一下就是冲着灯箱来的。
      e.stopPropagation()
      close()
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [close])

  const name = baseName(filePath)
  const v = previewOf(filePath).viewer
  const readOnlyView = isReadOnlyViewer(v)

  // 遮罩点击专用：进场保护期内当作双击的余波，忽略
  const closeFromMask = (): void => {
    if (performance.now() - bornRef.current < GUARD_MS) return
    close()
  }

  return createPortal(
    // data-rp-portal：挂在 body 上的弹层，点它（包括点自己的关闭按钮）不算「点右侧面板外面」，
    // 不然技能库这类抽屉里打开的灯箱一点就会把抽屉本身带着关掉（ui/rightPanelRegion.ts；
    // CanvasWikiDrawer.tsx 的 document mousedown 捕获监听只认 data-rp-region/data-rp-portal）。
    <PopExit><div className={`flb-overlay${open ? ' open' : ''}`} data-rp-portal="" onMouseDown={closeFromMask}>
      <div
        className="flb"
        role="dialog"
        aria-modal="true"
        // 面板内部的点击不该关掉灯箱（选中文字时鼠标常会松在遮罩上）
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flb-head">
          <span className="flb-name" title={filePath}>
            {name}
          </span>
          {dirty && <span className="flb-dirty">{tr('canvas.lightbox.unsaved')}</span>}
          {!!onSendToCanvas && (
            <button
              className="flb-x"
              data-tip={tr('canvas.lightbox.sendToCanvas')}
              onClick={() => {
                onSendToCanvas(filePath)
                close()
              }}
            >
              <CanvasIcon size={14} />
            </button>
          )}
          <button className="flb-x" data-tip={tr('canvas.lightbox.close')} onClick={close}>
            <CloseIcon size={14} />
          </button>
        </div>
        {/* data-view 保持 canvas.css 现有选择器的语义：只读查看器写它的种类（挂不透明深底），其余一律 'text' */}
        <div className="flb-body" data-view={readOnlyView ? v : 'text'}>
          {readOnlyView ? (
            <FilePreview path={filePath} active loop />
          ) : (
            <CodeView filePath={filePath} readOnly={readOnly} saveVia={saveVia} onDirtyChange={setDirty} />
          )}
        </div>
      </div>
    </div></PopExit>,
    document.body
  )
}
