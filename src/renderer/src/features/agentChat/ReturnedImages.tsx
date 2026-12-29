import { useCallback, useEffect, useLayoutEffect, useRef, useState, useId } from 'react'
import { ImagePopup, SharedImageSurface, type ImageNav } from '../../ui/ImagePopup'
import { createImageContinuity, type ImageContinuity } from '../../ui/imageContinuity'
import { zoomLabelsFrom } from '../../ui/ZoomableImage'
import { useStore } from '../../store'
import { safeChatImages,chatImageName,type ChatImage } from '../../../../shared/chatImages'
import {createVisibleImage,type ImageLoadState} from './imageLoading'
import { IMAGE_GROUP_PREVIEW } from './imageGroups.ts'
import { revealInList } from './revealInList.ts'
import { t as tNow, useT } from '../../i18n.ts'
import { ChevronDownIcon, ImageIcon } from '../../ui/Icons'

type ReadResult={ok:boolean;url?:string;error?:string;natural?:[number,number]}
let decoding=0
const pending:(()=>void)[]=[]
const read=async(im:ChatImage,original=false,active=()=>true):Promise<ReadResult>=>{
 if(decoding>=2)await new Promise<void>(resolve=>pending.push(resolve))
 else decoding++
 try{
  if(!active())return {ok:false}

  const r=chatImageName(im)?await window.api.chatImages.read(im,original):{ok:true,url:im.url}
  if(!r.ok||!r.url||original)return r
  const payload=atob(r.url.slice(r.url.indexOf(',')+1))
  const bytes=Uint8Array.from(payload,c=>c.charCodeAt(0))
  const blob=new Blob([bytes],{type:im.mimeType})
  const bitmap=await createImageBitmap(blob)
  try{
   const ratio=Math.min(1,384/Math.max(bitmap.width,bitmap.height))
   const canvas=document.createElement('canvas')
   canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio))
   const ctx=canvas.getContext('2d');if(!ctx)throw Error(tNow('chat.img.noPreview'))
   ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
   const url=canvas.toDataURL('image/png');canvas.width=canvas.height=0
   return {ok:true,url,natural:[bitmap.width,bitmap.height]}
  }finally{bitmap.close()}
 }catch{return {ok:false,error:tNow('chat.img.decodeRestorable')}}
 finally{const next=pending.shift();if(next)next();else decoding--}
}
/** `more` > 0：这是折起时露出来的最后一格，整格盖一颗「+N」钮，点它展开整组；这一格自己的图展开后才点得开，
 *  所以盖着的时候底下只垫一张不能点的缩略图（没读出来就什么都不垫），格子里只有「+N」这一颗能操作的钮。 */
function LazyImage({image,index,more,privateImage,onSurface,onOpen,onMore}:{image:ChatImage;index:number;more:number;privateImage?:true;onSurface:(key:string,s:ImageContinuity|null)=>void;onOpen:(surface:ImageContinuity|null,keyboard:boolean,trigger:HTMLElement)=>void;onMore:()=>void}):JSX.Element{
 const t=useT()
 const root=useRef<HTMLDivElement>(null)
 const button=useRef<HTMLButtonElement>(null)
 const natural=useRef<[number,number]>()
 const [surface,setSurface]=useState<ImageContinuity|null>(null)
 // Only commit owns listeners. Render/StrictMode initializers may be discarded;
 // the source effect (not a conditional img branch) owns one balanced lease.
 useLayoutEffect(()=>{
  if(privateImage||typeof document==='undefined'){setSurface(null);return}
  const owned=createImageContinuity()
  setSurface(owned)
  return()=>owned.dispose()
 },[privateImage])
 useLayoutEffect(()=>{onSurface(image.url,more>0?null:surface);return()=>onSurface(image.url,null)},[image.url,more,surface,onSurface])
 const [state,setState]=useState<ImageLoadState>({})
 const loader=useRef<ReturnType<typeof createVisibleImage>>()
 const [restoring,setRestoring]=useState(false)
 useEffect(()=>{
  const el=root.current
  if(!el)return
  let alive=true
  const controller=createVisibleImage(async active=>{const r=await read(image,false,active);if(active())natural.current=r.natural;return r},v=>{if(alive)setState(v)})
  loader.current=controller
  const observer=new IntersectionObserver(entries=>controller.visible(entries.some(e=>e.isIntersecting)),{threshold:0})
  observer.observe(el)
  return()=>{alive=false;observer.disconnect();controller.dispose();loader.current=undefined}
 },[image.url,image.mimeType])
 const restore=async()=>{
  setRestoring(true)
  try{const r=await window.api.chatImages.restore(image);if(r.ok)loader.current?.retry();else if(!r.cancelled)setState({error:r.error??t('chat.img.restoreFail')})}
  catch{setState({error:t('chat.img.restoreFailRetry')})}
  finally{setRestoring(false)}
 }
 const content=state.error?<div className="ac-returned-image-error" role="status">
   <span>{state.error}</span>
   <div className="ac-image-actions">
    <button type="button" className="chat-card-btn is-secondary is-sm" onClick={()=>loader.current?.retry()}>{t('chat.img.retryRead')}</button>
    {chatImageName(image)&&<button type="button" className="chat-card-btn is-secondary is-sm" disabled={restoring} onClick={()=>void restore()}>{restoring?t('chat.img.restoring'):t('chat.img.restoreOriginal')}</button>}
   </div>
  </div>:<button ref={button} type="button" aria-label={t('chat.img.enlargeAria',{n:index+1})} disabled={!state.url} onClick={e=>onOpen(surface,e.detail===0,e.currentTarget)}>
   {surface?<SharedImageSurface surface={surface} owner={button} src={state.url} natural={natural.current} alt={t('chat.img.altN',{n:index+1})} onError={()=>setState({error:t('chat.img.decodeTryRestore')})}/>:state.url?<img src={state.url} alt={t('chat.img.altN',{n:index+1})} onError={()=>setState({error:t('chat.img.decodeTryRestore')})}/>:null}
   {!state.url&&<span className="ac-image-placeholder">{t('chat.img.placeholder')}</span>}
  </button>
 // 被「+N」盖住时底下只垫一张不能点的缩略图：再放缩略图钮或读失败的「重试 / 恢复」，鼠标点不到、键盘却停得上去。读失败展开后照常显示
 const underlay=state.url?<img src={state.url} alt="" onError={()=>setState({error:t('chat.img.decodeTryRestore')})}/>:null
 return <div className="ac-returned-image-cell" ref={root}>
  {more>0?underlay:content}
  {/* data-hold-scroll：MessageList 看到点的是带这个标记的控件，就先停掉贴底跟随 —— 不然展开长出来的高度会把刚点的这一格顶走 */}
  {more>0&&<button type="button" className="ac-returned-more" data-hold-scroll="" aria-label={t('chat.img.showMore',{n:more})} onClick={onMore}>
   <span className="ui-chip ui-chip--status ac-returned-more-n" aria-hidden="true">{'+'+more}</span>
  </button>}
 </div>
}
/** Main signs content references. Pixels exist only in visible thumbnails or the open modal.
 *  一张卡画一组图：普通对话里是**一段**拿到的全部图（MessageList 按 imageGroups.ts 归好传进来），团队房间的私密调用仍是一次调用一张卡。 */
export function ReturnedImages({images,roomTaskPrivate}:{images:unknown;roomTaskPrivate?:true}):JSX.Element|null{
 const t=useT()
 // 这里只做边界重验、不卡张数：一段的图是几个来源拼起来的，单次结果 4 张的上限在归组时按来源各管各的（imageGroups.ts）
 const safe=safeChatImages(images,Infinity)
 // 图多时先露 IMAGE_GROUP_PREVIEW 张，最后一格标「+N」。一段往后长时这张卡不重挂（归组挂在段首那一轮），展开状态留得住；
 // 例外是这一段长过可见窗口、窗口跟着最新往后滑的时候（挂的那一轮被滑出去了），那时会回到折起
 const [expanded,setExpanded]=useState(false)
 const folds=safe.length>IMAGE_GROUP_PREVIEW
 const shown=folds&&!expanded?safe.slice(0,IMAGE_GROUP_PREVIEW):safe
 const more=safe.length-shown.length
 // 展开 / 收起之后把键盘焦点接住：刚点的那颗钮会从页面上消失，不接的话焦点掉回 body。只在用户点了之后接，挂载时不抢
 const card=useRef<HTMLElement>(null)
 const refocus=useRef(false)
 useEffect(()=>{
  if(!refocus.current)return
  refocus.current=false
  const root=card.current
  if(!root)return
  // 展开后焦点留在刚点的那一格（现在是它自己的缩略图钮）：位置没动，键盘接着往后走就是新露出来的图。
  // 这一格没有可点的缩略图（还没读完 / 读失败）才退到「收起」；收起后回到「+N」
  const target=expanded
   ?root.querySelector<HTMLElement>('.ac-returned-image-cell:nth-child('+IMAGE_GROUP_PREVIEW+') > button:not(:disabled)')??root.querySelector<HTMLElement>('.ac-returned-less')
   :root.querySelector<HTMLElement>('.ac-returned-more')
  if(!target)return
  // preventScroll：focus() 自己会去滚祖先容器（退到「收起」时它可能在好几屏之外；画布外壳也会被带着滚）
  target.focus({preventScroll:true})
  // 收起后「+N」可能已经在视口上方（展开时一组能有好几屏高）：把它带回来，不然焦点和刚收好的卡都在屏幕外
  if(!expanded)revealInList(target)
 },[expanded])
 const toggle=(next:boolean):void=>{refocus.current=true;setExpanded(next)}
 // 记下标而不是图本身：左右切换要按顺序走，下标超出（图列表变短）就当没打开
 const [previewIdx,setPreviewIdx]=useState<number|null>(null)
 const surfaces=useRef(new Map<string,ImageContinuity>())
 const register=useCallback((key:string,s:ImageContinuity|null)=>{if(s)surfaces.current.set(key,s);else surfaces.current.delete(key)},[])
 const [openId,setOpenId]=useState(0)
 const origin=useRef<{keyboard:boolean;trigger:HTMLElement|null}>({keyboard:false,trigger:null})
 const preview=previewIdx===null?null:safe[previewIdx]??null
 const [full,setFull]=useState<ImageLoadState&{owner?:string}>({})
 const overlayId=useId()
 useEffect(()=>{
  if(!preview){setFull({});return}
  let alive=true
  setFull({})
  void read(preview,true).then(r=>{if(alive)setFull({owner:preview.url,...(r.ok?{url:r.url}:{error:r.error})})},()=>{if(alive)setFull({owner:preview.url,error:t('chat.img.fullReadFail')})})
  const owner='chat-image-'+overlayId
  const previous=useStore.getState().fullscreenOverlay==='live-page'?null:useStore.getState().fullscreenOverlay
  useStore.getState().setFullscreenOverlay(owner)
  return()=>{alive=false;if(useStore.getState().fullscreenOverlay===owner)useStore.getState().setFullscreenOverlay(previous)}
 },[preview?.url,overlayId])
 if(!safe.length)return null
 const step=(d:number):void=>setPreviewIdx(i=>i===null?i:(i+d+safe.length)%safe.length)
 const currentFull=roomTaskPrivate||full.owner===preview?.url?full:{}
 const candidate=preview?surfaces.current.get(preview.url):null
 const shared=candidate?.available?candidate:null
 const nav:ImageNav|undefined=safe.length>1&&previewIdx!==null?{index:previewIdx,total:safe.length,prevLabel:t('chat.img.prev'),nextLabel:t('chat.img.next'),counter:t('chat.img.counter',{i:previewIdx+1,n:safe.length}),onPrev:()=>step(-1),onNext:()=>step(1)}:undefined
 return <>
  {/* 对话卡片材质的标准卡（chatCard.css）。ImagePopup 必须留在卡**外面**：卡片是 container（含布局约束），
      会成为 fixed 定位后代的包含块，弹窗放进去就被关在卡里了 */}
  <section ref={card} data-room-task-private={roomTaskPrivate === true ? '' : undefined} className="ac-returned-images chat-card" aria-label={t('chat.img.groupAria')}>
   <div className="chat-card-top">
    <span className="chat-card-eyebrow"><ImageIcon size={14}/><span className="chat-card-eyebrow-text">{t('chat.card.images')}</span></span>
    <span className="chat-card-status" data-status="hollow"><i aria-hidden="true"/>{t('chat.card.imageCount',{n:safe.length})}</span>
   </div>
   {/* 下标就是它在整组里的位置（露出来的是整组的前几张），点开大图后左右翻的是整组、不止露出来的这些 */}
   <div className="ac-returned-grid">
    {shown.map((im,i)=><LazyImage key={im.url} image={im} index={i} more={i===shown.length-1?more:0} privateImage={roomTaskPrivate} onSurface={register}
      onOpen={(surface,keyboard,trigger)=>{surface?.prepare(keyboard);origin.current={keyboard,trigger};setOpenId(n=>n+1);setPreviewIdx(i)}} onMore={()=>toggle(true)}/>)}
   </div>
   {folds&&expanded&&<button type="button" className="chat-card-btn is-secondary is-sm ac-returned-less" onClick={()=>toggle(false)}>{t('chat.img.showLess')}</button>}
  </section>
  {/* 放大统一走 ImagePopup（居中、适应窗口、可缩放拖动）；这里只负责读原图和占住全屏浮层 */}
  {preview&&<ImagePopup key={roomTaskPrivate?undefined:openId} className="ac-image-preview" src={currentFull.url} alt={t('chat.img.fullAlt')}
    status={currentFull.error??t('chat.img.fullLoading')} closeLabel={t('chat.img.closePreview')}
    zoomLabels={zoomLabelsFrom(t)} nav={nav} roomTaskPrivate={roomTaskPrivate}
    transition={roomTaskPrivate?undefined:{surface:shared,identity:overlayId+':'+preview.url,...origin.current,failed:!!currentFull.error}}
    onImageError={()=>setFull({owner:preview.url,error:t('chat.img.fullDecodeFail')})}
    onClose={()=>setPreviewIdx(null)}/>}
 </>
}
export function ReturnedImageNotice({notices}:{notices:string[]}):JSX.Element|null{
 const t=useT()
 const [folderError,setFolderError]=useState('')
 if(!notices.length)return null
 const distinct=[...new Set(notices)]
 return <details className="ac-image-notice chat-card">
  <summary><ImageIcon size={14}/>{t('chat.img.noticeSummary',{n:notices.length})}<ChevronDownIcon size={12} className="chat-card-chevron"/></summary>
  <p>{t('chat.img.noticeBody')}</p>
  {distinct.map(text=><p key={text}>{text}</p>)}
  <button type="button" className="chat-card-btn is-secondary is-sm" onClick={()=>{void window.api.chatImages.folder().then(r=>setFolderError(r.ok?'':r.error??t('chat.img.cantOpenFolder'))).catch(()=>setFolderError(t('chat.img.cantOpenFolder')))}}>{t('chat.img.openFolder')}</button>
  {folderError&&<span role="status">{folderError}</span>}
 </details>
}
