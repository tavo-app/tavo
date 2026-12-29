// 把已渲染的 markdown DOM 里的裸网址 / 本地路径变成可 Ctrl+点击的目标。
//
// ── 为什么是 DOM 后处理，不是渲染前替换 ────────────────────────────────
// 消息正文走的是共用的 renderMarkdown + dangerouslySetInnerHTML。在字符串阶段
// 插 <a> 标签会有两个麻烦：一是要处理 HTML 转义与已有标签的嵌套（把 <code> 里的
// 路径也包进去就乱了），二是那个渲染器是编辑器和对话共用的，改它会波及文档预览。
// 后处理只走**文本节点**，天然不会碰到已有的 <a>、属性值。
//
// ── 本地路径：先问磁盘再变链接（2026-12-23）──────────────────────────
// 我们要求 AI 用反引号写文件名，所以行内代码也要认（代码块不认）。认出来的只是「看起来像」：按会话目录解析、确实存在的才变成可点，
// 点开和回复末尾的文件链接同一个预览框；文件夹在访达里显示。
//
// ── 为什么必须 Ctrl/Cmd 点击 ──────────────────────────────────────────
// 对话正文是要被选中复制的（用户明确要求过「文字可选中可复制」）。裸点击就跳转
// 会让划词选择变成误触发，比不能点更烦人。
import { useEffect } from 'react'

import { codePath, splitByLinks, isFollowClick, type LinkHit } from './linkify.ts'
import { useBeforePaint } from './useBeforePaint.ts'
import { useSubscription } from '../../ui/effects'
import { useStore } from '../../store'
import { t as tr } from '../../i18n.ts'
import { collectLeaves } from '../../layout'
import { openInShelf, shelfWebTarget } from './shelfWeb.ts'

export function openUrl(url: string, leafId?: string): void {
  const st = useStore.getState()
  const shelf = shelfWebTarget(st, { leafId })
  if (shelf) {
    if (st.viewMode !== 'canvas') {
      st.setViewMode('canvas')
      st.focusCanvasNode(shelf.frameId, shelf.nodeId)
    }
    openInShelf(shelf.key, url, true)
    return
  }
  let frame = leafId ? st.canvas.frames.find((f) => f.nodes.some((n) => n.leafId === leafId)) : undefined
  if (!frame) {
    const projectId = leafId
      ? st.tabs.find((t) => collectLeaves(t.root).some((l) => l.id === leafId))?.projectId
      : st.activeProjectId
    frame =
      st.canvas.frames.find((f) => !f.parentId && f.projectId === projectId) ??
      st.canvas.frames.find((f) => !f.parentId)
  }
  if (!frame) {
    void window.api.shell.openExternal(url)
    return
  }
  if (st.viewMode !== 'canvas') st.setViewMode('canvas')
  st.addWebNode(frame.id, url)
}

/** 不进去找链接的容器：代码块里的路径由「复制」按钮负责；行内代码整段当一个路径认，走 decorate 里单独那条。 */
const SKIP = new Set(['A', 'CODE', 'PRE', 'SCRIPT', 'STYLE', 'TEXTAREA'])

type Probe = { absPath: string; isDir: boolean } | null
/** 问过的路径：在的一直记着（流式时正文每帧重画，要当场亮），不在的隔几秒可以再问（AI 可能先说路径后写文件） */
const probed = new Map<string, { v: Probe; at: number }>()
const MISS_MS = 5000, PROBE_BATCH = 15, PROBE_MAX = 60
const keyOf = (cwd: string, target: string): string => cwd + '\n' + target

function light(el: HTMLElement, v: Probe): void {
  if (!v) return
  el.classList.add('ac-link', 'ac-link-path')
  el.dataset.kind = v.isDir ? 'dir' : 'path'
  el.dataset.abs = v.absPath
  el.title = tr(v.isDir ? 'chat.link.revealFinder' : 'chat.link.preview')
}
/** 候选路径里已经问过的当场亮，没问过的攒着去问；回来时元素还在页面上才亮 */
async function probe(root: HTMLElement, cwd: string): Promise<void> {
  const want = new Set<string>()
  const each = (fn: (el: HTMLElement, target: string) => void): void => { for (const el of root.querySelectorAll<HTMLElement>('[data-path-cand]')) fn(el, el.dataset.pathCand!) }
  each((el, target) => {
    const hit = probed.get(keyOf(cwd, target))
    if (hit?.v) light(el, hit.v)
    else if ((!hit || Date.now() - hit.at > MISS_MS) && want.size < PROBE_MAX) want.add(target)
  })
  const list = [...want]
  if (probed.size > 4000) probed.clear()
  for (const t of list) probed.set(keyOf(cwd, t), { v: null, at: Date.now() }) // 占住：回来之前正文又重画，不重复问
  for (let i = 0; i < list.length; i += PROBE_BATCH) {
    const part = list.slice(i, i + PROBE_BATCH)
    const got = await window.api.fs.probePaths(part, cwd).catch(() => [])
    part.forEach((t, k) => probed.set(keyOf(cwd, t), { v: got[k] ?? null, at: Date.now() }))
  }
  if (list.length && root.isConnected) each((el, target) => light(el, probed.get(keyOf(cwd, target))?.v ?? null))
}

function decorate(root: HTMLElement): void {
  for (const el of root.querySelectorAll<HTMLElement>('code:not([data-path-cand])')) {
    if (el.closest('pre, a')) continue
    const p = codePath(el.textContent ?? '')
    if (p) el.dataset.pathCand = p
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      let p = n.parentElement
      while (p && p !== root) {
        if (SKIP.has(p.tagName)) return NodeFilter.FILTER_REJECT
        p = p.parentElement
      }
      return n.nodeValue && n.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
    }
  })
  for (const a of Array.from(root.querySelectorAll('a[href]'))) {
    const el = a as HTMLElement
    if (el.classList.contains('ac-link')) continue
    const href = el.getAttribute('href') ?? ''
    // 只接管真的能打开的东西；锚点跳转（#xxx）留给它自己
    if (!href || href.startsWith('#')) continue
    el.classList.add('ac-link', 'ac-link-url')
    el.dataset.kind = 'url'
    el.dataset.target = href
    el.title = tr('chat.link.openBrowser')
  }

  const targets: Text[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) targets.push(n as Text)

  for (const node of targets) {
    const text = node.nodeValue ?? ''
    const parts = splitByLinks(text)
    if (parts.length === 1 && !parts[0].hit) continue // 没命中，原样不动
    const frag = document.createDocumentFragment()
    for (const p of parts) {
      if (!p.hit) {
        frag.appendChild(document.createTextNode(p.text))
        continue
      }
      const a = document.createElement('span')
      a.textContent = p.text
      if (p.hit.kind === 'path') a.dataset.pathCand = p.hit.target // 存在才亮，见 probe
      else {
        a.className = 'ac-link ac-link-url'
        a.dataset.kind = 'url'
        a.dataset.target = p.hit.target
        a.title = tr('chat.link.openBrowser')
      }
      frag.appendChild(a)
    }
    node.parentNode?.replaceChild(frag, node)
  }
}

/**
 * 给一个容器挂上链接识别与点击处理。
 *
 * @param ref 容器（消息正文那个 div）
 * @param dep 内容变化的依据 —— 流式输出时正文每帧都在变，必须跟着重做
 * @param cwd 会话目录：相对路径按它认
 * @param onOpenFile 点了一个确实存在的文件（预览框由调用方画）
 *
 * 识别在绘制之前做（useBeforePaint，2026-11-26）：流式淡入要在它之后拆文本节点，顺序见 useBeforePaint.ts 文件头。
 */
export function useLinkify(ref: React.RefObject<HTMLElement>, dep: unknown, leafId: string | undefined, cwd: string | undefined, onOpenFile: (absPath: string) => void): void {
  useBeforePaint(() => {
    const el = ref.current
    if (!el) return
    decorate(el)
    void probe(el, cwd ?? '')
  }, [ref, dep, cwd])

  // 按住 ⌘/Ctrl 时整段正文切到「可点」外观。**一次全亮**，不是划过哪个亮哪个 ——
  // 后者要一个个试才知道哪些能点。松开或窗口失焦立刻还原（失焦那条不能省：
  // 切走时按键抬起事件收不到，class 会永久挂着）。
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const sync = (on: boolean): void => {
      el.classList.toggle('ac-mod-down', on)
    }
    const down = (e: KeyboardEvent): void => sync(e.ctrlKey || e.metaKey)
    const up = (e: KeyboardEvent): void => sync(e.ctrlKey || e.metaKey)
    const off = (): void => sync(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', off)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', off)
    }
  }, [ref])

  useSubscription((emit: (e: MouseEvent) => void) => {
    const el = ref.current
    el?.addEventListener('click', emit)
    return () => el?.removeEventListener('click', emit)
  }, (e) => {
    const t = (e.target as HTMLElement)?.closest?.('.ac-link') as HTMLElement | null
    if (!t) return
    // **真 <a> 的默认跳转无论如何都要拦住。**放它过去的话，Electron 会拿
    // 整个渲染进程去导航那个网址 —— 工作台直接变成一个网页，回不来。
    // 放在 isFollowClick 之前：裸点击（用户在划词选择）同样不能让它跑掉。
    if (t.tagName === 'A') e.preventDefault()
    // 裸点击留给选中文字 —— 只有 Ctrl/Cmd 才跳转
    if (!isFollowClick(e)) return
    e.preventDefault()
    e.stopPropagation()
    const kind = t.dataset.kind
    if (kind === 'url') { if (t.dataset.target) openUrl(t.dataset.target, leafId) }
    else if (!t.dataset.abs) return
    else if (kind === 'dir') void window.api.fs.showInFolder(t.dataset.abs)
    else onOpenFile(t.dataset.abs)
  })
}

export type { LinkHit }
