// 只读文件预览的**唯一组件**：画板文件节点（含自由节点）、文件灯箱、全屏预览框（含工作栏内嵌）都嵌它。
// 里面放哪种查看器只问 shared/filePreview.ts 的 previewOf（spec 4.3）：
//   image → CanvasImageViewer · video → <video class="cfile-video"> · audio → CanvasAudioPlayer
//   重查看器（isHeavyPreview：3D 的 glb / gltf / fbx / obj / stl 与 PDF）→ HeavyViewer（隔离 webview 里的 three.js / pdf.js，Task 7）
//   'none'（已知是二进制、本期预览不了）→ PreviewUnavailable（data-state="unavailable"）
// 代码编辑、网页、Markdown、灯箱的写文件通道**不进这里**，各走各的组件，只共享那一份判定。
//
// 根节点 `.fp-root[data-viewer][data-state]` 是验收脚本与 CSS 的抓手（重查看器的根由 HeavyViewer 自己出，data-state 是它的状态机）。
// maximized / zoom / revision / budgetKey 原样交给 HeavyViewer（最大化不吃 CSS 捏合、刷新号变了换票重开；budgetKey 给 Task 8 的内存预算）。
import { useT } from '../../i18n.ts'
import { isHeavyPreview, previewOf } from '../../../../shared/filePreview.ts'
import { easfileUrl } from '../../../../shared/mediaExts.ts'
import { CanvasImageViewer } from '../canvas/CanvasImageViewer'
import { CanvasAudioPlayer } from '../canvas/CanvasAudioPlayer'
import { HeavyViewer } from './HeavyViewer'
import { PreviewUnavailable } from './PreviewUnavailable'
import './filePreview.css'

export type FilePreviewProps = {
  path: string
  /** 选中 / 最大化 / 灯箱与预览框里恒为 true：图片的滚轮缩放、重查看器的工具条与指针只在这时生效（平时归画布） */
  active: boolean
  maximized?: boolean
  zoom?: number
  /** 文件被改写后的刷新号：地址带上它，免得拿到改之前的缓存（重查看器：换票重开） */
  revision?: number
  budgetKey?: string
  loop?: boolean
  videoRef?: React.Ref<HTMLVideoElement>
}

type FpState = 'ready' | 'unavailable'

export function FilePreview(props: FilePreviewProps): JSX.Element {
  const { path, active, maximized, zoom, revision, budgetKey, loop, videoRef } = props
  const tr = useT()
  const kind = previewOf(path)
  const v = kind.viewer
  // key：换了文件或查看器就整个重新挂载——重新问闸、重新过下载闸、重新计时（Task 7 评审 Minor 1：画板节点的 viewPath 会跟着改名变）
  if (isHeavyPreview(kind)) return <HeavyViewer key={kind.viewer + '|' + path} path={path} viewer={kind.viewer} active={active} maximized={maximized} zoom={zoom} revision={revision} budgetKey={budgetKey} />
  let state: FpState = 'ready'
  let body: JSX.Element
  if (v === 'image') body = <CanvasImageViewer filePath={path} revision={revision} active={active} />
  else if (v === 'video')
    body = <video className="cfile-video" src={easfileUrl(path) + (revision ? '?artifact=' + revision : '')} controls playsInline preload="metadata" loop={loop} ref={videoRef} />
  else if (v === 'audio') body = <CanvasAudioPlayer filePath={path} />
  else {
    state = 'unavailable'
    body = <PreviewUnavailable path={path} message={tr('viewer.preview.unavailable')} />
  }
  return (
    <div className="fp-root" data-viewer={v} data-state={state}>
      {body}
    </div>
  )
}
