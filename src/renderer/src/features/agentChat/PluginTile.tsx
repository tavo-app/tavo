// 插件 logo 方块（2026-10-20）：插件执行卡片的品牌位、正文插件芯片的「冒头」logo 共用一套判断。
//   · 单色线条图标（SVG 用 currentColor）→ 品牌色渐变方块上按 --b-ink 上色（同征询卡 .cc2-logo）
//   · 彩色图标 / 已知品牌 logo → 图标本身铺满方块（它自带底色，再叠渐变就脏了）
//   · 都没有 → 渐变方块 + 名字首字
// 芯片是在 Markdown 渲染出来的 DOM 上后处理的（usePluginChips），不走 React，所以同一套判断另给一个写到芯片上的版本（applyChipTile）。
import { useMemo, type CSSProperties, type JSX } from 'react'
import type { PluginInfo } from '../../../../shared/types'
import { brandVars } from '../../../../shared/cardBrand.ts'
import { brandLogoSvgFor, isTintableSvg, ownPluginLogoFor } from '../canvas/pluginLogos'

type TileInfo = Pick<PluginInfo, 'displayName' | 'name' | 'iconDataUrl' | 'brandColor'>
type TileModel =
  | { mode: 'mask'; src: string }
  | { mode: 'img'; src: string }
  | { mode: 'svg'; svg: string }
  | { mode: 'letter'; letter: string }

export function tileModel(info: TileInfo): TileModel {
  // 自家插件的彩色底板 logo 优先于自带的单色线条图标（同 PluginLogo，见 canvas/ownPluginLogos.ts）
  const own = ownPluginLogoFor(info.name)
  if (own) return { mode: 'svg', svg: own }
  const src = info.iconDataUrl
  if (src && src.startsWith('data:image/')) return isTintableSvg(src) ? { mode: 'mask', src } : { mode: 'img', src }
  const svg = brandLogoSvgFor(info.name) ?? brandLogoSvgFor(info.displayName)
  if (svg) return { mode: 'svg', svg }
  return { mode: 'letter', letter: [...(info.displayName || info.name || '?')][0] ?? '?' }
}

/** 品牌色 → 卡片 / 芯片上的三个颜色变量；没有品牌色就不给，样式表里退到产品中性色 */
export function brandStyle(color: string | undefined): CSSProperties | undefined {
  const v = brandVars(color, document.documentElement.dataset.theme === 'light')
  return v ? ({ '--b-rgb': v.rgb, '--b-hi': v.hi, '--b-ink': v.ink } as CSSProperties) : undefined
}

const maskCss = (src: string): string => `url("${src.replace(/["\\\n\r]/g, '')}") center / contain no-repeat`

export function PluginTile({ info, className }: { info: TileInfo; className: string }): JSX.Element {
  const m = useMemo(() => tileModel(info), [info.iconDataUrl, info.name, info.displayName]) // eslint-disable-line react-hooks/exhaustive-deps
  if (m.mode === 'img') return <span className={className} data-tile="full" aria-hidden="true"><img src={m.src} alt="" /></span>
  if (m.mode === 'svg') return <span className={className} data-tile="full" aria-hidden="true" dangerouslySetInnerHTML={{ __html: m.svg }} />
  if (m.mode === 'mask') return <span className={className} data-tile="glyph" aria-hidden="true"><i style={{ WebkitMask: maskCss(m.src), mask: maskCss(m.src) }} /></span>
  return <span className={className} data-tile="glyph" aria-hidden="true"><b data-letter={m.letter} /></span>
}

/** 同一套判断给正文芯片用：芯片的 logo **画在芯片自己的 ::before / ::after 上**，不放子元素——
 *  任何子元素（哪怕是空的、绝对定位的）在复制 / innerText 里都会被当成块，整段复制时插件名前后多出换行（2026-10-20 真机验收抓到）。
 *  这里只往芯片上写数据属性与 CSS 变量；图形只来自主进程给的 data URL 与内置的可信 SVG 串（编码后放进 url()）。 */
/** 给内置 SVG 串补上命名空间声明（已有就不动）：作为 data URL 背景图时必须有 */
export function withXmlns(svg: string): string {
  return /^<svg\b[^>]*\sxmlns=/.test(svg) ? svg : svg.replace(/^<svg\b/, '<svg xmlns="http://www.w3.org/2000/svg"')
}
export function applyChipTile(el: HTMLElement, info: TileInfo): void {
  const m = tileModel(info)
  const url = (src: string): string => `url("${src.replace(/["\\\n\r]/g, '')}")`
  if (m.mode === 'img') { el.dataset.tile = 'full'; el.style.setProperty('--ac-pchip-img', url(m.src)) }
  // 内置 logo 串是给 innerHTML 用的、没写 xmlns；当背景图（独立 SVG 文档）用时没有它浏览器不画（2026-11-20：自家彩色 logo 上线后芯片成了空块）
  else if (m.mode === 'svg') { el.dataset.tile = 'full'; el.style.setProperty('--ac-pchip-img', url('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(withXmlns(m.svg)))) }
  else if (m.mode === 'mask') { el.dataset.tile = 'glyph'; el.dataset.glyph = 'mask'; el.style.setProperty('--ac-pchip-mask', url(m.src)) }
  else { el.dataset.tile = 'glyph'; el.dataset.glyph = 'letter'; el.dataset.letter = m.letter }
}
