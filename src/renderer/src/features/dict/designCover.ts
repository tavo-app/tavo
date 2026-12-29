// 设计参考的芯片 → 它的预览图（随包封面 public/design-covers/<slug>.jpg）。引用悬停卡（agentChat/ReferencePreview）用。
// **不引 design-systems.json（774KB）**：对话界面常驻，目录数据只在选型台和 designCoverLookup.ts 里按需加载。
// 路径约定由 designCdn.test.mjs 守着（封面清单里写的就是这个路径），文件在不在由 designCover.test.ts 核对。
import { translate } from '../../../../shared/i18n/index.ts'

const coverOf = (slug: string): string => `design-covers/${slug}.jpg`

/** 选型台注册的芯片：id 就是 `design:<slug>` / `design-source:<slug>`（DesignPicker） */
export function designCoverOf(chipId: string): string | undefined {
  const slug = /^design(?:-source)?:([a-z0-9][a-z0-9-]*)$/.exec(chipId)?.[1]
  return slug ? coverOf(slug) : undefined
}

/** 「引用源码」的提示词：本地文件名是 `<slug>-<sha256>.html`（main/designSource.ts 的 saveDesignSource） */
export function designCoverInPrompt(prompt: string): string | undefined {
  const slug = /design-references[\\/]([a-z0-9][a-z0-9-]*)-[0-9a-f]{64}\.html/.exec(prompt)?.[1]
  return slug ? coverOf(slug) : undefined
}

/** 设计参考提示词的第一行写着是哪一套（designPrompt 的 heading）。两种界面语言都认：提示词跟着当时的语言走，历史里可能是另一种 */
export function designTitleIn(prompt: string): string | undefined {
  const first = prompt.trimStart().split('\n', 1)[0].trim()
  for (const lang of ['zh', 'en'] as const) {
    const [head, tail] = translate(lang, 'dictUi.ds.prompt.heading').split('{title}')
    if (first.length > head.length + tail.length && first.startsWith(head) && first.endsWith(tail)) return first.slice(head.length, first.length - tail.length)
  }
  return undefined
}
