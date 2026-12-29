import { useEffect, type RefObject } from 'react'
import type { PluginInfo } from '../../../../shared/types'
import { useBeforePaint } from './useBeforePaint.ts'
import { t as tr } from '../../i18n.ts'
import { findMentions, type MentionName } from './pluginMentions.ts'
import { applyChipTile, brandStyle } from './PluginTile'
import { dockPanelOf } from './pluginDock.ts'

const SKIP = new Set(['A', 'CODE', 'PRE', 'SCRIPT', 'STYLE', 'TEXTAREA', 'BLOCKQUOTE', 'BUTTON'])
const CHIP = 'pluginChip' // dataset 键 → data-plugin-chip

function skipped(n: Node, root: HTMLElement): boolean {
  for (let p = n.parentElement; p && p !== root; p = p.parentElement) {
    if (SKIP.has(p.tagName) || p.classList.contains('ac-link') || p.dataset[CHIP] !== undefined) return true
  }
  return false
}

function chipNode(info: PluginInfo, text: string, canOpen: boolean): HTMLElement {
  const el = document.createElement('span')
  el.className = 'ac-pchip'
  el.dataset[CHIP] = info.id
  el.dataset.text = text
  if (canOpen) { el.dataset.panel = '1'; el.setAttribute('role', 'button'); el.tabIndex = 0 }
  el.setAttribute('aria-label', tr('chat.pchip.aria', { name: info.displayName }))
  el.dataset.tip = tr(canOpen ? 'chat.pchip.tipPanel' : 'chat.pchip.tipTools', { name: info.displayName })
  const style = brandStyle(info.brandColor) as Record<string, string> | undefined
  if (style) for (const [k, v] of Object.entries(style)) el.style.setProperty(k, v)
  // logo 画在芯片的伪元素上（见 applyChipTile）：芯片里只有插件名这一段文字，复制出来和原文一字不差
  applyChipTile(el, info)
  el.textContent = text
  return el
}

/** 名字旁边「点明是插件」的字样可能被加粗 / 斜体拆在隔壁文本节点里：隔壁节点只在同一个块级元素内才算上下文，不跨段落 / 列表项 */
const BLOCK = 'p,li,h1,h2,h3,h4,h5,h6,td,th,blockquote,pre,div,ul,ol,table,tr'

function wrap(root: HTMLElement, names: readonly MentionName[], byId: ReadonlyMap<string, PluginInfo>): void {
  // 先把所有文本节点（含被跳过的）连同文字、所属块级元素、是否跳过一次记下来：下面替换节点会改 DOM，邻居的文字要按替换前的读
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const all: { node: Text; text: string; block: Element | null; skip: boolean }[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const node = n as Text
    const text = node.nodeValue ?? ''
    all.push({ node, text, block: node.parentElement?.closest(BLOCK) ?? null, skip: !text.trim() || skipped(node, root) })
  }
  all.forEach((cur, k) => {
    if (cur.skip) return
    const prev = all[k - 1]
    const next = all[k + 1]
    const hits = findMentions(cur.text, names, {
      before: prev && prev.block === cur.block ? prev.text : '',
      after: next && next.block === cur.block ? next.text : ''
    })
    if (!hits.length) return
    const frag = document.createDocumentFragment()
    let at = 0
    for (const h of hits) {
      const info = byId.get(h.id)
      if (!info) continue
      if (h.start > at) frag.appendChild(document.createTextNode(cur.text.slice(at, h.start)))
      frag.appendChild(chipNode(info, cur.text.slice(h.start, h.end), dockPanelOf(info) !== null))
      at = h.end
    }
    if (at === 0) return
    if (at < cur.text.length) frag.appendChild(document.createTextNode(cur.text.slice(at)))
    cur.node.parentNode?.replaceChild(frag, cur.node)
  })
}

/** 拆回原文：芯片换成它当初替换掉的那段文字，再把相邻文本节点并起来 */
function unwrap(root: HTMLElement): void {
  const chips = root.querySelectorAll<HTMLElement>('[data-plugin-chip]')
  if (!chips.length) return
  for (const c of chips) c.replaceWith(document.createTextNode(c.dataset.text ?? c.textContent ?? ''))
  root.normalize()
}

export function usePluginChips(ref: RefObject<HTMLElement>, text: string, names: readonly MentionName[] | undefined,
    plugins: readonly PluginInfo[] | undefined, onOpen: ((pluginId: string) => void) | undefined): void {
  // 包芯片在绘制之前做（2026-11-26）：排在 useLinkify 之后、流式淡入之前，顺序见 useBeforePaint.ts 文件头
  useBeforePaint(() => {
    const el = ref.current
    if (!el || !names?.length || !plugins?.length) return
    wrap(el, names, new Map(plugins.map((p) => [p.id, p])))
    return () => unwrap(el)
  }, [ref, text, names, plugins])

  useEffect(() => {
    const el = ref.current
    if (!el || !onOpen) return
    const open = (e: Event): void => {
      const chip = (e.target as HTMLElement | null)?.closest?.('[data-plugin-chip][data-panel]') as HTMLElement | null
      if (!chip) return
      // 选字时（拖选经过 / 结束在芯片上）不当成点击
      const sel = window.getSelection()
      if (e.type === 'click' && sel && !sel.isCollapsed && sel.containsNode(chip, true)) return
      e.preventDefault()
      onOpen(chip.dataset[CHIP]!)
    }
    const key = (e: KeyboardEvent): void => { if (e.key === 'Enter' || e.key === ' ') open(e) } // ime-allow: 芯片是 role=button 的可点元素，回车 / 空格是按钮的键盘激活，不是文本输入
    el.addEventListener('click', open)
    el.addEventListener('keydown', key)
    return () => { el.removeEventListener('click', open); el.removeEventListener('keydown', key) }
  }, [ref, onOpen])
}
