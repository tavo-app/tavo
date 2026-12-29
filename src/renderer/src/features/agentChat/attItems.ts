// 用户消息附件行的条目：附件（图片 / 文件）+ 被隐藏的「@ 引用展开段」里的引用，纯函数（UserAttachments.tsx 画它）。
import { displayKindOf, type SentFile } from '../../../../shared/attachments.ts'
import { refKindOf, refPathOf, type RefItem, type RefKind } from '../../../../shared/refBlock.ts'

export interface AttImage { path: string; url: string }
/** 一个附件的统一形状（图片 / 文件）。path 可能为空（手机带来的文件只有名字） */
export interface AttItem {
  key: string
  kind: 'image' | 'file' | 'folder' | 'ref'
  name: string
  path: string
  size?: number
  image?: AttImage
  /** 去重：这张图在消息里被 `@图片N` 引用过——不再另画一个引用图标，浮层里标出这个名字 */
  alias?: string
  /** kind = 'ref' 时：引用的类型与展开内容（来自被隐藏的「@ 引用展开段」） */
  refKind?: RefKind
  content?: string
}

/** 超过这个数就折成「前 N 个 + +M」 */
export const ATT_VISIBLE = 3

const baseName = (p: string): string => p.split(/[\\/]/).pop() || p

export function attItemsOf(images: readonly AttImage[] | undefined, files: readonly SentFile[] | undefined, refs?: readonly RefItem[] | null): AttItem[] {
  const base = attFiles(images, files)
  if (!refs?.length) return base
  const out = base.map((a) => ({ ...a }))
  const extra: AttItem[] = []
  refs.forEach((r, i) => {
    const p = refPathOf(r)
    const hit = p ? out.find((a) => a.kind !== 'ref' && !a.alias && a.path === p) : undefined
    if (hit) { hit.alias = '@' + r.name; return }
    extra.push({ key: 'r:' + i + ':' + r.name, kind: 'ref', refKind: refKindOf(r), name: '@' + r.name, path: '', content: r.content })
  })
  return [...out, ...extra]
}

function attFiles(images: readonly AttImage[] | undefined, files: readonly SentFile[] | undefined): AttItem[] {
  return [
    ...(images ?? []).map((im): AttItem => ({ key: 'i:' + im.path, kind: 'image', name: baseName(im.path), path: im.path, image: im })),
    // 手机上传的图片也在 files 里（只有名字）：按 kind / 扩展名认成图片图标（displayKindOf）；有磁盘路径就能点开大图，没有就只是个图片图标
    ...(files ?? []).map((f, i): AttItem => {
      const p = f.srcPath ?? f.path
      // 文件夹（从灵动岛拖进来的原位置，名字以 / 结尾）：画成文件夹、写出名字，不报大小（那只是目录项的几十字节）。
      // 不分开的话它和普通文件同一个图标，用户把「××截图」文件夹看成了发出一张截图（2026-12-21）
      if (/[\\/]$/.test(f.name)) return { key: 'f:' + (f.path || f.name) + ':' + i, kind: 'folder', name: f.name.replace(/[\\/]+$/, ''), path: p }
      const kind = displayKindOf(f.name, f.kind === 'other' ? undefined : f.kind)
      return { key: 'f:' + (f.path || f.name) + ':' + i, kind, name: f.name, path: p, size: f.size, ...(kind === 'image' && p ? { image: { path: p, url: '' } } : {}) }
    })
  ]
}

