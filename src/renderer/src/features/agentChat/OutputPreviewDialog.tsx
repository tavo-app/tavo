// 会话文件的第二级预览：目录点文件后，用原生 modal 显示内容。
// 读取与渲染全部复用画布/助理已有的安全通道；这里不新增文件 IPC，也不把路径拼给任意 iframe。
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { TurnOutput } from '../../../../shared/turnOutput.ts'
import { useT } from '../../i18n.ts'
import { CloseIcon, FilesIcon, FolderOpenIcon, MaximizeIcon, RestoreIcon } from '../../ui/Icons'
import { CodeView } from '../editor/CodeView'
import { WebView } from '../web/WebView'
import { FilePreview } from '../preview/FilePreview'
import { fileUrlOf } from '../../store/shared'
import { previewOf, isReadOnlyViewer } from '../../../../shared/filePreview.ts'
import { AssistantFilePreview } from '../assistant/AssistantFiles'
import { ASSISTANT_FILE_KINDS, type AssistantFileKind } from '../assistant/assistantFileOf.ts'
import { openTurnOutput } from './openTurnOutput'
import { PopExit } from '../../ui/PopExit'

const assistantKindOf = (path: string): AssistantFileKind | undefined => {
  const ext = path.split('.').pop()?.toLowerCase()
  return ASSISTANT_FILE_KINDS.find((kind) => kind === ext)
}

/**
 * `initialFull`（Task 6B，用户「打开的窗口面板有点小」）：一打开就是全屏，仍可点按钮 / 双击标题栏收回居中大小。
 * `onLocate`：调用方自己的「在画布打开」（工作栏：`placeConversationAsset` 的手动交接）——给了就替代 `openTurnOutput`，返回 true
 * 关框、返回一句话就留在框里显示它（比如画框 5 个位满了）；也不走 `assistant/files` 分支（工作栏的文件来自项目回执，路径里恰好有
 * `assistant/files` 也按普通预览）。`null` = 这份文件没有画布去处（协作文件 / 代码档）：不出「在画布打开」，同样不走助理分支。
 */
export function OutputPreviewDialog({ output, leafId, onClose, initialFull, onLocate }: {
  output: TurnOutput; leafId?: string; onClose: () => void; initialFull?: boolean; onLocate?: (() => Promise<true | string>) | null
}): JSX.Element {
  const tr = useT()
  const dialog = useRef<HTMLDialogElement>(null)
  const [note, setNote] = useState('')
  /** 全屏：铺满整个窗口（四周留一圈边），再点收回原来的居中大小；双击标题栏同效 */
  const [full, setFull] = useState(!!initialFull)
  const assistantKind = !onLocate && onLocate !== null && /[\\/]assistant[\\/]files[\\/]/.test(output.path) ? assistantKindOf(output.path) : undefined

  useEffect(() => {
    if (assistantKind) return
    const previous = document.activeElement as HTMLElement | null
    const el = dialog.current
    el?.showModal()
    return () => { el?.close(); if (previous?.isConnected) previous.focus({ preventScroll: true }) }
  }, [assistantKind])

  if (assistantKind) {
    return <AssistantFilePreview file={{ name: output.title, path: output.path, kind: assistantKind, bytes: 0 }} canPlace={false} onPlace={() => undefined} onClose={onClose} />
  }

  const locate = async (): Promise<void> => {
    setNote('')
    if (onLocate) {
      const done = await onLocate()
      if (done === true) onClose()
      else setNote(done)
      return
    }
    const result = await openTurnOutput(output, leafId)
    if (!result.ok) { setNote(tr('chat.out.openFail')); return }
    onClose()
  }
  // data-esc-claim：开着时认领 Esc——画布在 window 捕获阶段听 Esc 退出最大化，只给带它的弹层让路（工作栏从最大化的对话里打开时，
  // Esc 只关这个框；底部「会话文件」那一行本来也挂着，同一个意思）
  return createPortal(
    <PopExit><dialog ref={dialog} className={`ac-output-preview${full ? ' is-full' : ''}`} aria-label={output.title} data-esc-claim="true"
      onCancel={(e) => { e.preventDefault(); onClose() }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
      onKeyDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <header className="ac-output-preview-head" onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest('button')) setFull((v) => !v) }}>
        <span className="ac-output-preview-icon"><FilesIcon size={16} /></span>
        <span className="ac-output-preview-copy"><strong>{output.title}</strong><small>{output.path}</small></span>
        {onLocate !== null && (
          <button type="button" className="ac-out-act" data-testid="out-preview-canvas" data-tip={tr('chat.out.canvas')} aria-label={tr('chat.out.canvas')} onClick={() => void locate()}><FilesIcon size={14} /></button>
        )}
        <button type="button" className="ac-out-act" data-tip={tr('chat.out.reveal')} aria-label={tr('chat.out.reveal')} onClick={() => void window.api.fs.showInFolder(output.path)}><FolderOpenIcon size={14} /></button>
        <button type="button" className="ac-out-act" data-tip={tr('chat.out.openSys')} aria-label={tr('chat.out.openSys')} onClick={() => void window.api.fs.openPath(output.path)}><span aria-hidden="true" className="ac-out-ext">↗</span></button>
        <button type="button" className="ac-out-act" data-testid="out-preview-full" data-tip={tr(full ? 'chat.out.exitFull' : 'chat.out.full')} aria-label={tr(full ? 'chat.out.exitFull' : 'chat.out.full')} aria-pressed={full} onClick={() => setFull((v) => !v)}>{full ? <RestoreIcon size={14} /> : <MaximizeIcon size={14} />}</button>
        <button autoFocus type="button" className="ac-outputs-x" aria-label={tr('chat.out.close')} onClick={onClose}><CloseIcon size={14} /></button>
      </header>
      <OutputPreviewBody output={output} />
      {note && <p className="ac-outputs-note" role="status">{note}</p>}
    </dialog></PopExit>, document.body
  )
}

/** 预览框的内容区（工作栏文件页签内嵌的也是它）。看法只问 previewOf：
 *  只读那几种（图片 / 视频 / 音频 / 3D / PDF）和预览不了的 'none' → FilePreview（后者显示「预览不了」块 + 两颗按钮）；
 *  html → 网页；Markdown / 文本 / 认不出的 → 只读 CodeView（二进制它自己会提示）。 */
export function OutputPreviewBody({output}:{output:Pick<TurnOutput,'path'|'at'>}):JSX.Element {
  const nodeId='output-preview-'+useId()
  const v = previewOf(output.path).viewer

  return (
      <div className="ac-output-preview-body">
        {/* 改过的文件带上修改时间（revision）：地址不变的话会拿到改之前的缓存 */}
        {(isReadOnlyViewer(v) || v === 'none') && <FilePreview path={output.path} active revision={output.at} />}
        {v === 'html' && <WebView url={fileUrlOf(output.path)} free nodeId={nodeId} selected zoom={1} maximized keepAlive />}
        {(v === 'md' || v === 'text') && <CodeView filePath={output.path} readOnly />}
      </div>
  )
}
