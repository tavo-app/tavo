import { useState } from 'react'
import { FavoritesPanel } from '../web/FavoritesPanel'
import { BROWSER_GROUP_IDS } from '../web/favoriteGroups'
import { WebView } from '../web/WebView'
import { useT } from '../../i18n.ts'

// 创作参考面板的「浏览器」页签（2026-11-17）：去外部参考站找灵感，不经过设计选型台那套筛选。
//
// 两态，没有第三态：
//  · 落地 —— 收藏夹，四条带标题的横排（设计 / 动效 / 规范 / 开发）。**和画布浏览器共用同一份库**，
//    在这里删的站、加的站，画布浏览器里也是那个样子（这是「不要变成第二个收藏夹」的意思）。
//  · 浏览 —— 面板整幅变网页。照搬选型台预览那套（DesignPicker 的 .dsp-spec-dialog）：
//    自带一条标题行 + 完整的 <WebView>，WebView 自己的地址栏 / 前进后退照样露出来。
//    同一个面板里两个页签长得不一样才是毛病。
//
// **当前在哪个站是宿主存的**（url / onUrl 两个 prop）：浮层「点外面收起」会把整棵子树卸载，
// 存在本组件里的话，看完一个站回来又得从头点一遍。折叠在哪个分类不要紧，那个留本地。
export function BrowserTab({
  query,
  url,
  onUrl
}: {
  /** 创作参考面板顶上那个全局搜索框；收藏夹自带的那个会因此不渲染 */
  query: string
  /** 当前打开的站，null = 停在落地页 */
  url: string | null
  onUrl: (url: string | null) => void
}): JSX.Element {
  const tr = useT()
  const [folder, setFolder] = useState('')
  if (url === null)
    return (
      <div className="dict-browser-home">
        <FavoritesPanel
          groupIds={BROWSER_GROUP_IDS}
          externalQuery={query}
          folder={folder}
          onFolder={setFolder}
          onOpen={onUrl}
          bookmark={null}
          onCloseBookmark={() => {}}
          visible
          active
        />
      </div>
    )
  return (
    <div className="dict-browser">
      <header>
        <button className="dict-browser-back" onClick={() => onUrl(null)}>
          ‹ {tr('dictUi.browser.favorites')}
        </button>
        <b>{(() => { try { return new URL(url).hostname } catch { return url } })()}</b>
        <button className="ui-btn ui-btn--sm" onClick={() => onUrl(null)}>
          {tr('dictUi.browser.back')}
        </button>
      </header>
      <div className="dict-browser-frame">
        {/* 地址栏那颗「⌂」交给这个页签：不接管的话 WebView 会在面板里套出第二套收藏夹首页
            （3D 文件夹网格 + 第二个搜索框 + 全部 7 类），一次点击把 D3 / §6.4 / 反目标全撞了 */}
        <WebView key={url} url={url} selected onHome={() => onUrl(null)} />
      </div>
    </div>
  )
}
