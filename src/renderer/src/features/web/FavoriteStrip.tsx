import {useEffect,useRef,useState} from 'react'
import type {FavoriteSite} from '../../../../shared/browserFavorites'
import {useT} from '../../i18n'

// 一排站点卡（横滚 + 拖动 + 右端「›」）。2026-11-17 从 FavoritesPanel 原样抽出来：
// 浏览器页签的落地页要同时挂四排，原来那份是写死在面板里的一个闭包（一份 row ref、一份 more 状态），
// 复用等于四排共用一个滚动位置。**样式类名一个都没改**，favorites.css 里那一整套继续生效。

/** 卡片底色轮转。和文件夹封面那组共用一份，别各写各的 */
export const FAVORITE_COLORS=['#ad8cff','#f75b30','#73a9ac','#c6f477','#b5b5c1','#edbacb']

export function FavoriteStrip({sites,busy,onOpen,onRemove,onRemovePreview,emptyText}:{
 sites:FavoriteSite[]
 busy:boolean
 onOpen:(url:string)=>void
 onRemove:(site:FavoriteSite)=>void
 onRemovePreview:(site:FavoriteSite)=>void
 emptyText:string
}):JSX.Element{
 const tr=useT()
 const [more,SM]=useState(false)
 const row=useRef<HTMLDivElement>(null),drag=useRef<{x:number;left:number;moved:boolean}|null>(null),moved=useRef(false)
 // 右端那颗「›」只在真的还有内容没露出来时出现；滚动 / 尺寸变化都要重算。
 // wheel 要自己接管：竖滚轮在横向列表上默认滚不动父级，用户会以为卡住了
 useEffect(()=>{const el=row.current;if(!el)return;const sync=():void=>SM(el.scrollWidth-el.clientWidth-el.scrollLeft>4);sync();const ro=new ResizeObserver(sync);ro.observe(el);el.addEventListener('scroll',sync,{passive:true});const wheel=(e:WheelEvent):void=>{if(e.ctrlKey||Math.abs(e.deltaX)>=Math.abs(e.deltaY))return;const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?el.clientWidth:1);const end=el.scrollWidth-el.clientWidth;if((delta>0&&el.scrollLeft<end-1)||(delta<0&&el.scrollLeft>1)){e.preventDefault();e.stopPropagation();el.scrollLeft+=delta}};el.addEventListener('wheel',wheel,{passive:false});return()=>{ro.disconnect();el.removeEventListener('scroll',sync);el.removeEventListener('wheel',wheel)}},[sites])
 return <div className="favorite-strip"><div className="favorite-row" ref={row}
 onPointerDown={e=>{if(e.button!==0||e.pointerType==='touch'||(e.target as HTMLElement).closest('.favorite-site-actions'))return;drag.current={x:e.clientX,left:e.currentTarget.scrollLeft,moved:false};moved.current=false}}
 onPointerMove={e=>{const d=drag.current;if(!d)return;const dx=e.clientX-d.x;if(Math.abs(dx)>6){d.moved=true;moved.current=true;e.currentTarget.setPointerCapture(e.pointerId);e.currentTarget.scrollLeft=d.left-dx}}}
 onPointerUp={()=>{drag.current=null;setTimeout(()=>{moved.current=false},0)}} onPointerCancel={()=>{drag.current=null;moved.current=false}}
 onClickCapture={e=>{if(moved.current){e.stopPropagation();e.preventDefault()}}}>
 {sites.map((s,i)=><article key={s.id} className="favorite-site" style={{background:FAVORITE_COLORS[i%FAVORITE_COLORS.length]}}><button className="favorite-site-open" disabled={!s.url} onClick={()=>s.url&&onOpen(s.url)}>
 <div className="favorite-preview"><span>{['◯','⌁','✦','↗','⌘'][i%5]}</span>{s.preview?<img src={s.preview} alt={tr('web.fav.previewAlt',{name:s.name})} draggable={false} loading="lazy" onError={e=>{e.currentTarget.hidden=true;const label=e.currentTarget.nextElementSibling;if(label)label.textContent=tr('web.fav.previewExpired')}}/>:null}<small>{s.preview?tr('web.fav.localPreview'):tr('web.fav.noPreview')}</small></div>
 <div className="favorite-site-text"><h3>{s.name} <span>↗</span></h3><p>{s.description||tr('web.fav.personal')}</p><small>{s.url?new URL(s.url).hostname:tr('web.fav.urlPending')}</small></div></button><div className="favorite-site-actions">{s.preview&&<button disabled={busy} onClick={()=>onRemovePreview(s)}>{tr('web.fav.removePreview')}</button>}<button disabled={busy} onClick={()=>onRemove(s)}>{tr('web.fav.removeSite')}</button></div></article>)}
 {!sites.length&&<p>{emptyText}</p>}</div>{more&&<button aria-label={tr('web.fav.scrollRight')} className="favorite-more" onClick={()=>row.current?.scrollBy({left:360,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})}><i className="favorite-particles" aria-hidden="true"><b/><b/><b/><b/></i><span>›</span><small>{tr('web.more')}</small></button>}</div>
}
