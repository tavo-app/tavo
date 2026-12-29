// 画布媒体节点公用工具：文件 → pane + easfile:// URL 编码（图片 / 动图 / 视频共用）。

import type { PaneState } from '../../layout'
import { fileUrlOf } from '../../store/shared'
import { previewOf, previewPaneKind } from '../../../../shared/filePreview.ts'

// 扩展名分类搬去了 mediaExts.ts（零 import，能单测）——这里原样 re-export，现有 import 一个都不用改。
// 「能不能预览、用什么打开」不在这里判，只问 shared/filePreview.ts 的 previewOf。
export {
  IMAGE_EXTS,
  VIDEO_EXTS,
  AUDIO_EXTS,
  isImagePath,
  isVideoPath,
  isAudioPath,
  easfileUrl
} from './mediaExts'

const ext = (p: string): string => p.split('.').pop()?.toLowerCase() ?? ''

/** .html/.htm —— 唯一一种「两种看法都合理」的文件：既能渲染成页面，也能看源码。
 *  所以用户手动拖/挑它进画布时要问一句，不能替他定。 */
export const isHtmlPath = (p: string): boolean => {
  const e = ext(p)
  return e === 'html' || e === 'htm'
}

/**
 * 文件路径 → 画布节点的 pane。
 *
 * `as` 是给 .html 用的显式选择：`'web'` 渲染成页面、`'code'` 看源码。
 * 不传的话 .html 仍按渲染走 —— **那是给程序调用方保底的**（MCP 的
 * `canvas_open_html` / `canvas_open_file` 自己就说清了要哪种），
 * 用户手动拖进来的那几条路径必须先问，见 HtmlOpenChoice。
 */
export function paneForFile(path: string, as?: 'web' | 'code'): PaneState {
  const e = ext(path)
  if (e === 'html' || e === 'htm') {
    return as === 'code' ? { kind: 'code', filePath: path } : { kind: 'web', url: fileUrlOf(path) }
  }
  // 只读查看器那几种（图片 / 动图 / 视频 / 音频 / 3D / PDF）都归 image 型节点，里面放哪种查看器由 FilePreview
  // 按 previewOf 决定。复用 image 型是刻意的（不改 pane.kind 的取值）：data-kind 只挑 CSS 色相、不参与逻辑，
  // 新增一种 kind 反而要动更多地方、还要管存盘兼容。其余（Markdown / 文本 / 认不出的 / 'none'）照旧是代码节点。
  return previewPaneKind(previewOf(path)) === 'image' ? { kind: 'image', filePath: path } : { kind: 'code', filePath: path }
}

// easfileUrl 2026-11-15 搬去 mediaExts.ts（零 import 叶子），已加进文件开头那串转出名单，
// 原调用方 `import { easfileUrl } from './media'` 一个都不用改。搬家的原因见那边的注释。
