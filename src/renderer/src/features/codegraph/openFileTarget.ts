// 代码地图上「点文件就打开」的落点判定。纯函数，零 react / store（依赖注入），可单测。
//
// 画布里：在地图所在的**同一 Frame** 开预览节点 —— 复用 openArtifact，同文件不重复开、直接聚焦已有的；
// 分屏里：走既有 tabsSlice.openFile（向右分屏出预览）。
// 图上的 id 是相对项目根、'/' 分隔（codeGraphAnalyze 给的）；root 是项目绝对路径。
import { previewOf } from '../../../../shared/filePreview.ts'

/** 归一化相对 id（去掉 . 与 ..）；逃出项目根的返回 null——图上的 `../shared/x.ts` 这类跨包引用不在这个项目里，不开。 */
export function fileAbsPath(root: string, rel: string): string | null {
  if (rel.startsWith('/') || /^[A-Za-z]:[\\/]/.test(rel)) return rel
  const parts: string[] = []
  for (const seg of rel.split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') { if (!parts.length) return null; parts.pop(); continue }
    parts.push(seg)
  }
  if (!parts.length) return null
  const win = root.includes('\\') && !root.includes('/')
  const sep = win ? '\\' : '/'
  const base = root.replace(/[\\/]+$/, '')
  return base + sep + parts.join(sep)
}

/** 有扩展名才当文件；模块级图（Swift 的 target 之类）的 id 没有扩展名，点了不该去开一个不存在的文件。 */
const looksLikeFile = (rel: string): boolean => /\.[A-Za-z0-9]+$/.test(rel.split('/').pop() ?? '')

export function openGraphFile(root: string, rel: string, deps: {
  frameId?: string
  openArtifact: (frameId: string, pane: { kind: 'code' | 'image'; filePath: string }, options?: { switchView?: boolean; focus?: boolean }) => unknown
  openFile: (abs: string) => unknown
}): void {
  if (!looksLikeFile(rel)) return
  const abs = fileAbsPath(root, rel)
  if (!abs) return
  if (deps.frameId) {
    // 显式抢镜头：这是用户在地图上点了一个文件，当然要带他过去。
    // openArtifact 默认安静（AI 放产物不该抢视线），要聚焦就得自己写出来
    // 本期不接新查看器（spec 第六节 11）：只问 previewOf「是不是图片」；PDF / 3D 落成代码节点，画板上渲染时会自动升级成预览
    deps.openArtifact(deps.frameId, { kind: previewOf(abs).viewer === 'image' ? 'image' : 'code', filePath: abs }, { switchView: true, focus: true })
  } else deps.openFile(abs)
}
