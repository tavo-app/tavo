import {useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore,type CSSProperties} from 'react'
import {STICKERS,type Favorites,type FavoriteChange,type FavoriteSite} from '../../../../shared/browserFavorites'
import {ShelfFavorites} from './ShelfFavorites'
import {FavoriteStrip,FAVORITE_COLORS} from './FavoriteStrip'
import {groupFolders,groupedSites,navFolders} from './favoriteGroups'
import {flushSync} from 'react-dom'
import {favNavFolded,popDelay,prefersReducedMotion,setFavNavFolded,slideFavNav,subscribeFavNav} from './favNavFold.ts'
import {ChevronDownIcon} from '../../ui/Icons'
import {PopExit} from '../../ui/PopExit'
import './favorites.css'
import {useT} from '../../i18n'
import {favoriteFolderName} from './favoriteFolderName.ts'
import { isImeComposing } from '../../ui/imeEnter.ts'
type Capture={name:string;url:string;guestId?:number}
const popAt=(i:number):CSSProperties=>({'--pop-delay':popDelay(i)+'ms'} as CSSProperties)
/**
 * 收藏夹面板。两个可选 prop 是**浏览器页签的分叉，不传就是今天的画布浏览器**（一行行为不变）：
 *  · `groupIds` —— 落地页改成这几条带标题的横排（不再是 3D 文件夹网格），导轨默认也只列它们。
 *  · `externalQuery` —— 宿主自己有搜索框（创作参考面板顶上那个），自带的这个就不渲染，
 *    否则一个页签里会出现两个搜索框。
 *  · `bare` —— 对话工作栏的浏览器：分类在窄轨下面的凸起里（ShelfWebCategories），这里不画顶上那条导航。
 *  · `list` —— 同上那一页的收藏列表：和资产页一样一行一个，代替横排的卡片与文件夹网格；弹窗、增删改还是这一套。
 */
export function FavoritesPanel({folder,onFolder,onOpen,bookmark,onCloseBookmark,visible,active,groupIds,externalQuery,bare,list}:{folder:string;onFolder:(id:string)=>void;onOpen:(url:string)=>void;bookmark:Capture|null;onCloseBookmark:()=>void;visible:boolean;active:boolean;groupIds?:readonly string[];externalQuery?:string;bare?:boolean;list?:boolean}):JSX.Element{
 const tr=useT()
 const folderName=(f:{id:string;name:string;builtin?:boolean}):string=>favoriteFolderName(tr,f)
 const [data,setData]=useState<Favorites|null>(null),[error,E]=useState(''),[busy,B]=useState(false),[notice,N]=useState(''),[lastFolder,L]=useState('')
 const [name,SN]=useState(''),[url,SU]=useState(''),[dest,SD]=useState(''),[capture,SC]=useState(false)
 const [edit,SE]=useState<{id?:string;name:string;sticker:string}|null>(null),[localQuery,SQ]=useState(''),[showAll,SA]=useState(false),[paused,SP]=useState(false)
 /** 宿主给了搜索框就听它的（两个搜索框同时在一个页签里会很怪） */
 const query=externalQuery??localQuery
 const folderTimer=useRef<ReturnType<typeof setTimeout>>()
 useEffect(()=>()=>clearTimeout(folderTimer.current),[])
 const host=useRef<HTMLDivElement>(null)
 // 收藏栏折叠 / 展开（favNavFold.ts）：状态全局一份；move 只标被点的这一个正在滑
 const folded=useSyncExternalStore(subscribeFavNav,favNavFolded)
 const [move,SM]=useState<''|'opening'|'closing'>(''),moving=useRef(move)
 moving.current=move
 // 展开到一半就卸载：全局高度还没改，替它收尾
 useEffect(()=>()=>{if(moving.current==='opening')setFavNavFolded(false)},[])
 // 全局高度与本条版式要在同一次提交里换，否则会错开一帧
 const settle=():void=>flushSync(()=>{if(moving.current==='opening')setFavNavFolded(false);SM('')})
 /** 箭头朝向与读屏状态：滑动中按正要去的方向报，不等滑完 */
 const shown=move?move==='opening':!folded
 const toggleFold=():void=>{if(moving.current)settle();const opening=favNavFolded();if(prefersReducedMotion())return setFavNavFolded(!opening);if(!opening)setFavNavFolded(true);SM(opening?'opening':'closing')}
 // 等 is-moving 的版式落到 DOM 再起滑动；展开要滑完才改全局高度（网页框尺寸只变一次）。清理 = 换版式那次提交里撤动画
 useLayoutEffect(()=>{if(move&&host.current)return slideFavNav(host.current,move==='opening',settle)},[move])
 // 逐个弹出比滑动长一点：单独记一个「刚展开」，弹完摘掉，免得以后重渲染再播
 const [pop,SPop]=useState(false)
 useEffect(()=>{if(move==='opening')SPop(true);else if(move==='closing')SPop(false)},[move])
 useEffect(()=>{if(!pop)return;const t=setTimeout(()=>SPop(false),900);return()=>clearTimeout(t)},[pop])
 useEffect(()=>{void window.api.browser.favorites().then(setData).catch(e=>E(String(e)));return window.api.browser.onFavorites(setData)},[])
 useEffect(()=>{if(bookmark){SN(bookmark.name);SU(bookmark.url);SD(folder||'media');SC(false);E('')}},[bookmark,folder])
 useEffect(()=>{if(!host.current)return;let intersecting=true;const sync=():void=>SP(!intersecting||document.hidden||!visible||!active);const io=new IntersectionObserver(e=>{intersecting=e[0].isIntersecting;sync()});io.observe(host.current);document.addEventListener('visibilitychange',sync);sync();return()=>{io.disconnect();document.removeEventListener('visibilitychange',sync)}},[visible,active])
 useEffect(()=>{if(!bookmark&&!edit&&lastFolder!=='manual')return;const close=(e:KeyboardEvent):void=>{if(e.key==='Escape'&&!isImeComposing(e)){if(edit)SE(null);else {onCloseBookmark();L('')}}if(e.key==='Tab'){const dialog=host.current?.querySelectorAll<HTMLElement>('[role=dialog]');const items=dialog?.[dialog.length-1]?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select');if(items?.length){const first=items[0],last=items[items.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}}};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close)},[bookmark,edit,lastFolder,onCloseBookmark])
 const change=async(op:FavoriteChange):Promise<boolean>=>{B(true);E('');try{const res=await window.api.browser.change(op);setData(res.data);N(op.type==='save'?(res.warning||tr('web.fav.saved')):'');return true}catch(e){E(String(e).replace(/^Error:.*?: /,''));return false}finally{B(false)}}
 const current=data?.folders.find(f=>f.id===folder)
 // 浏览器页签下搜索**也只搜落地那几类** —— 导轨把办公 / 服务器 / 自媒体藏在「显示全部分类」后面，
 // 搜索却搜得到的话就是两处判据不一致（输个 o 就能搜出 Notion / 抖音，正撞「别混成一锅」那条反目标）
 const sites=data?.sites.filter(s=>(!folder||s.folderId===folder)&&(!groupIds||showAll||groupIds.includes(s.folderId))&&(!query||(s.name+s.description+(s.url||'')).toLowerCase().includes(query.toLowerCase())))||[]
 const colors=FAVORITE_COLORS
 const removeSite=(s:FavoriteSite):void=>{if(confirm(tr('web.fav.removeConfirm',{name:s.name})))void change({type:'remove',id:s.id})}
 const strip=(list:FavoriteSite[]):JSX.Element=><FavoriteStrip sites={list} busy={busy} onOpen={onOpen} onRemove={removeSite} onRemovePreview={s=>void change({type:'removePreview',id:s.id})} emptyText={tr('web.fav.empty')}/>
 // 导轨：浏览器页签只列落地那几条（「显示全部分类」才露出办公 / 服务器 / 自媒体）；
 // **画布浏览器不传 groupIds，照旧列全部** —— 这里写成 navFolders(…, groupIds??[], …) 会让它空掉
 const nav=groupIds?navFolders(data?.folders||[],groupIds,showAll):data?.folders||[]
 return <div className={'favorites-root'+(paused?' is-paused':'')+(groupIds?' is-browser':'')+(list?' is-list':'')} ref={host}>
 {!bare&&<div className={'favorites-bar'+(folded&&!move?' is-folded':'')+(move?' is-moving is-'+move:'')+(pop||move==='opening'?' is-popping':'')}>
 <nav className="favorites-nav"><button style={popAt(0)} onClick={()=>onFolder('')}>☆ {tr('web.fav.all')}</button>{nav.map((f,i)=><button key={f.id} style={popAt(i+1)} className={folder===f.id?'active':''} onClick={()=>onFolder(f.id)}>{f.sticker} {folderName(f)}</button>)}{groupIds&&!showAll&&(data?.folders.length||0)>nav.length&&<button className="favorites-nav-more" style={popAt(nav.length+1)} onClick={()=>SA(true)}>{tr('web.fav.showAllFolders')}</button>}</nav>
 <button className="favorites-fold ui-btn ui-btn--icon ui-btn--sm" aria-expanded={shown} aria-label={tr(shown?'web.fav.fold':'web.fav.unfold')} onClick={toggleFold}><span data-tip={tr(shown?'web.fav.fold':'web.fav.unfold')}><ChevronDownIcon size={14}/></span></button></div>}
 {visible&&list&&<ShelfFavorites sites={sites} folder={current} title={current?folderName(current):tr('web.fav.all')} query={localQuery} onQuery={SQ} busy={busy} onOpen={onOpen} onRemove={removeSite}
  onAdd={()=>{SN('');SU('');SD(folder||'media');SC(false);L('manual')}} onEdit={f=>SE({...f})}/>}
 {visible&&!list&&<><div className={'favorites-content'+(groupIds&&!folder&&!query?' is-landing':'')}><header><div><button className="favorites-back" onClick={()=>onFolder('')}>{tr('web.favorites')}{current?' / '+folderName(current):''}</button><h2>{current?folderName(current):tr('web.fav.tagline')}</h2></div>{externalQuery===undefined&&<input aria-label={tr('web.fav.searchAria')} placeholder={tr('web.fav.searchPlaceholder')} value={localQuery} onChange={e=>SQ(e.target.value)}/>}</header>
 {!groupIds&&!folder&&!query&&<div className="favorite-folders">{data?.folders.map((f,i)=><button key={f.id} className="favorite-folder" onClick={e=>{const b=e.currentTarget;b.classList.add('entering');clearTimeout(folderTimer.current);folderTimer.current=setTimeout(()=>{onFolder(f.id);b.classList.remove('entering')},matchMedia('(prefers-reduced-motion: reduce)').matches?0:220)}} onContextMenu={e=>{e.preventDefault();SE({...f})}}>
 <span className="favorite-folder-art"><span className="favorite-back"/><span className="favorite-sheet one">↗</span><span className="favorite-sheet two">{data.sites.find(s=>s.folderId===f.id)?.name.slice(0,2)||'＋'}</span><span className="favorite-sheet three">✦</span><span className="favorite-front"><i>{f.sticker}</i><i style={{color:colors[i%colors.length]}}>✦</i></span></span><strong>{folderName(f)}</strong><small>{tr(f.builtin?'web.fav.folderMetaBuiltin':'web.fav.folderMetaCustom',{n:data.sites.filter(s=>s.folderId===f.id).length})}</small></button>)}<button className="favorite-new" onClick={()=>SE({name:'',sticker:'✦'})}>{tr('web.fav.newFolder')}</button></div>}
 {/* 浏览器页签的落地页：四条带标题的横排。**搜索态不走它** —— 那时候要的是跨分类平铺（下面那一支） */}
 {groupIds&&!folder&&!query&&groupedSites(data?.sites||[],groupFolders(data?.folders||[],groupIds)).map(({folder:f,sites:list})=><section key={f.id} className="favorite-group">
 {/* 右键标题改名 / 换贴纸 —— 这个页签没有 3D 文件夹网格，改名入口只能挂在分组标题上 */}
 <h3 onContextMenu={e=>{e.preventDefault();SE({...f})}}>{f.sticker} {folderName(f)} <small>{tr('web.fav.siteCount',{n:list.length})}</small></h3>{strip(list)}</section>)}
 {(folder||query)&&<><div className="favorite-count">{tr('web.fav.siteCount',{n:sites.length})} <button onClick={()=>{SN('');SU('');SD(folder||'media');SC(false);L('manual')}}>{tr('web.fav.addSite')}</button></div>{strip(sites)}</>}
 <footer>{tr('web.fav.footerLogin')} <span>{tr('web.fav.footerHint')}</span></footer></div></>}
 {notice&&<div className="favorite-notice" role="status">{notice}<button className="ui-btn ui-btn--sm" onClick={()=>{onFolder(lastFolder);N('')}}>{tr('web.fav.enterFolder')}</button><button className="ui-btn ui-btn--sm" onClick={()=>N('')}>×</button></div>}
 {error&&!(bookmark||edit||lastFolder==='manual')&&<div role="alert">{error}</div>}
 {(bookmark||lastFolder==='manual')&&<PopExit><div className="favorite-overlay" data-pop-scrim=""><section className="favorite-dialog" data-pop="panel" role="dialog" aria-modal="true" aria-label={tr('web.fav.saveSite')}><h3>{tr('web.fav.saveSite')}</h3><label>{tr('web.fav.name')}<input autoFocus maxLength={120} value={name} onChange={e=>SN(e.target.value)}/></label><label>{tr('web.fav.url')}<input value={url} onChange={e=>SU(e.target.value)}/></label><label>{tr('web.fav.saveTo')}<select value={dest} onChange={e=>SD(e.target.value)}>{data?.folders.map(f=><option key={f.id} value={f.id}>{folderName(f)}</option>)}</select></label><button className="ui-btn" onClick={()=>SE({name:'',sticker:'✦'})}>{tr('web.fav.newFolder')}</button><label className="favorite-check"><input type="checkbox" checked={capture} disabled={!bookmark?.guestId} onChange={e=>SC(e.target.checked)}/>{tr('web.fav.capturePreview')}</label><p role="alert">{error}</p><div className="favorite-dialog-actions"><button className="ui-btn" disabled={busy} onClick={()=>{onCloseBookmark();L('')}}>{tr('web.cancel')}</button><button className="ui-btn ui-btn--primary" disabled={busy} onClick={async()=>{if(await change({type:'save',folderId:dest,name,url,guestId:bookmark?.guestId,capture})){L(dest);onCloseBookmark()}}}>{busy?tr('web.fav.saving'):tr('web.fav.save')}</button></div></section></div></PopExit>}
 {edit&&<PopExit><div className="favorite-overlay" data-pop-scrim=""><section className="favorite-dialog" data-pop="panel" role="dialog" aria-modal="true" aria-label={tr('web.fav.customFolder')}><h3>{edit.id?tr('web.fav.editFolder'):tr('web.fav.newFolderTitle')}</h3><label>{tr('web.fav.name')}<input autoFocus maxLength={40} value={edit.name} onChange={e=>SE({...edit,name:e.target.value})}/></label><div className="favorite-stickers">{STICKERS.map(st=><button aria-label={tr('web.fav.sticker',{s:st})} className={edit.sticker===st?'active':''} key={st} onClick={()=>SE({...edit,sticker:st})}>{st}</button>)}</div><p role="alert">{error}</p><div className="favorite-dialog-actions"><button className="ui-btn" disabled={busy} onClick={()=>SE(null)}>{tr('web.cancel')}</button><button className="ui-btn ui-btn--primary" disabled={busy} onClick={async()=>{B(true);E('');try{const r=await window.api.browser.change({type:'folder',...edit});setData(r.data);SD(edit.id||r.data.folders.at(-1)!.id);SE(null)}catch(e){E(String(e))}finally{B(false)}}}>{tr('web.fav.saveFolder')}</button></div></section></div></PopExit>}
 </div>
}
