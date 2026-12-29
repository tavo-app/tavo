// 画布「插入」选择器里「文档 / 多媒体」两档的扩展名清单 —— **纯数据 + 纯函数，零 import**，
// 主进程（fs:findByKind 扫盘时筛）和渲染层（文件夹视图里筛）共用一份，不会各写各的。
//
// 「多媒体」= 图片 + 视频 + 音频 + 3D 模型（3D 原来单独一档，2026-10-13 并进来）。
// 只做分类，不声明画布能渲染哪些；点了不认识的格式由插入逻辑决定怎么处理。
// 漏一个格式的表现是「我的 .pptx 在筛选里凭空消失」，不报错，所以清单有测试锁。

export type PickerKind = 'docs' | 'media'

/** 常见办公 / 文档格式：纯文本与标记语言、PDF、Word / Excel / PowerPoint（含 WPS）、
 *  OpenDocument、Apple iWork、电子书、表格数据。**不含源码与 JSON / YAML 这类配置** —— 那些属于「全部」。 */
export const PICKER_DOC_EXTS: ReadonlySet<string> = new Set([
  'md', 'markdown', 'mdx', 'txt', 'rtf', 'html', 'htm', 'tex',
  'pdf', 'epub', 'mobi',
  'doc', 'docx', 'dot', 'dotx', 'wps', 'wpt',
  'xls', 'xlsx', 'xlsm', 'xlsb', 'xlt', 'xltx', 'et', 'csv', 'tsv',
  'ppt', 'pptx', 'pps', 'ppsx', 'pot', 'potx', 'dps',
  'odt', 'ods', 'odp', 'odg',
  'pages', 'numbers', 'key'
])

export const PICKER_MEDIA_EXTS: ReadonlySet<string> = new Set([
  // 图片
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif', 'tif', 'tiff', 'heic', 'heif',
  // 视频
  'mp4', 'm4v', 'webm', 'mov', 'mkv', 'ogv', 'avi', 'flv', 'wmv', 'mpg', 'mpeg',
  // 音频
  'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'aiff', 'aif', 'wma',
  // 3D 模型
  'glb', 'gltf', 'obj', 'fbx', 'stl', 'usdz', 'ply', '3mf', 'dae'
])

const extOf = (p: string): string => {
  const base = p.split(/[\\/]/).pop() ?? ''
  const i = base.lastIndexOf('.')
  return i <= 0 ? '' : base.slice(i + 1).toLowerCase() // 隐藏文件 `.md` 没有扩展名
}

export const matchesPickerKind = (p: string, kind: PickerKind): boolean =>
  (kind === 'docs' ? PICKER_DOC_EXTS : PICKER_MEDIA_EXTS).has(extOf(p))

export interface PickerFileLike { path: string; rel: string; name: string; time: number }

/** 文件夹视图的顺序：**根目录下的文件在前，然后按所在文件夹路径分组**（访达的「目录在前」同一思路），
 *  同一文件夹里按名称升序；再用 rel 兜底，保证稳定。「最近」视图的顺序：创建时间倒序。 */
export function sortPickerFiles<T extends PickerFileLike>(list: readonly T[], by: 'tree' | 'recent'): T[] {
  const dirOf = (f: T): string => f.rel.slice(0, Math.max(0, f.rel.length - f.name.length)).replace(/[\\/]$/, '')
  const cmp = (a: string, b: string): number => a.localeCompare(b, 'zh-CN', { sensitivity: 'base', numeric: true })
  return [...list].sort(by === 'recent'
    ? (a, b) => b.time - a.time || cmp(a.rel, b.rel)
    : (a, b) => {
        const da = dirOf(a), db = dirOf(b)
        if (da !== db) return da === '' ? -1 : db === '' ? 1 : cmp(da, db)
        return cmp(a.name, b.name) || cmp(a.rel, b.rel)
      })
}
