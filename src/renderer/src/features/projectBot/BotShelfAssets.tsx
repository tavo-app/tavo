// Bot 对话工作栏的「资产」页：样子、分类、页签条、刷新都是个人对话那一套（ShelfAssetPages 用的同一批组件），数据只有这段对话封存过的交付记录。
// 一条记录证明「交过这个文件」，不代表能按名字去打开一个路径，所以点一行只展开它的提交版本。
// 「+」是另一回事（2026-12-28）：用户自己在项目里挑一个文件，按路径开成页签，和个人对话同一套（shelfProjectFiles）。
import {useId,useRef,useState} from 'react'
import type {BotConversationKey} from '../../../../shared/botConversation'
import {replyTime,shelfSections} from '../../../../shared/conversationShelf'
import {useT} from '../../i18n'
import {RefreshIcon} from '../../ui/Icons'
import {useRequest} from '../../ui/effects'
import {MotionDisclosure} from '../../ui/motion/MotionDisclosure'
import {KIND_ICON} from '../agentChat/outputKindIcon'
import {ShelfAssetCategories,type ShelfPageHosts} from '../agentChat/ShelfCategories'
import {ShelfTabStrip,panelDomId,tabDomId} from '../agentChat/ShelfTabStrip'
import {DIR_TAB,NEW_TAB,assetStripIds,sortByKeys,splitAssetOrder} from '../agentChat/shelfTabOrder'
import {closeTarget} from '../agentChat/shelfTabGeometry'
import {useShelfPageSwap} from '../agentChat/shelfPageSwap'
import {useShelfFullOpen} from '../agentChat/shelfFullOpen'
import {ProjectFilePage,ProjectFileStart,isProjectFile,projectFileKey,type ProjectFile} from '../agentChat/shelfProjectFiles'
import type {ShelfUiFeed} from '../agentChat/conversationShelfFeed'
import '../agentChat/assetTransfer.css'
import {botShelfFiles,botShelfFilter,type BotShelfFile} from './botShelfModel'

function Row({file}:{file:BotShelfFile}){
 const t=useT(),id=useId(),[open,setOpen]=useState(false),Icon=KIND_ICON[file.kind]
 return <div data-bot-shelf-file={file.name??''}>
  <div className="cs-asset-line"><button type="button" className="asset-shelf-row" aria-expanded={open} aria-controls={id} onClick={()=>setOpen(v=>!v)}>
   <span className="asset-shelf-glyph"><Icon size={20}/></span>
   <span className="asset-shelf-copy"><b dir="auto">{file.name??t('teamUi.bot.shelf.handoffFile')}</b><small>{file.digest.slice(0,12)}</small></span></button></div>
  <MotionDisclosure open={open} id={id}><div className="pbot-shelf-digest"><small>{t('botInspector.claudeFile.digest')}</small><code>{file.digest}</code></div></MotionDisclosure>
 </div>
}
export function BotShelfAssets({conversation:k,feed,cwd,leafId,hosts,started,waiting,failed}:{conversation:BotConversationKey;feed:ShelfUiFeed;hosts:ShelfPageHosts;leafId:string;
 /** 项目目录：「+」在这里面找文件 */
 cwd?:string;
 /** 说过话才有记录可读；没说过话就是空的，不是「正在读」 */
 started:boolean;waiting:boolean;failed:boolean}){
 const t=useT(),idBase=useId(),[trail,setTrail]=useState<(string|null)[]>([null]),[filter,setFilter]=useState(feed.prefs.filter)
 const cursor=trail.at(-1)??null
 const {data:page,error,loading,reload}=useRequest(waiting||failed||!started?null:JSON.stringify([k.projectId,k.botId,k.conversationId,cursor]),async()=>{
  const r=await window.api.projectBots.readHistory(k,'conversation',cursor)
  if(!r.ok)throw Error('history')
  return r.value
 })
 const files=page?botShelfFilter(botShelfFiles(k,page.rows),filter):[]
 const note=failed?t('teamUi.bot.chat.loadError'):error?t('botInspector.archiveReadFailed'):waiting||(loading&&!page)?t('teamUi.bot.loading'):files.length?null:t('teamUi.bot.shelf.empty.assets')
 // 从项目里打开的文件记在这段对话的工作栏记忆里：切到别的组这一页会卸载，回来页签还在
 const p=feed.prefs,host=useRef<HTMLDivElement>(null),[,redraw]=useState(0)
 const set=(next:Partial<typeof p>)=>{Object.assign(p,next);redraw(n=>n+1)}
 const {open,layer,fold}=useShelfFullOpen({leafId,here:()=>!!host.current?.isConnected})
 const opened=p.files.filter(isProjectFile),keyOf=(f:ProjectFile)=>projectFileKey(f.path)
 const order=assetStripIds(opened.map(keyOf),false,0,p.fresh)
 const current=p.file&&order.includes(p.file)?p.file:DIR_TAB,file=opened.find(f=>keyOf(f)===current)??null
 const {leaving}=useShelfPageSwap({host,current,data:file,order,kind:'page',active:hosts.shown})
 const go=(id:string|null,more:Partial<typeof p>={})=>{fold();set({file:id===DIR_TAB?null:id,...more})}
 const openHere=(f:ProjectFile)=>go(keyOf(f),{fresh:false,files:opened.some(x=>x.path===f.path)?opened:[...opened.slice(-11),f]})
 const close=(id:string)=>{
  const more=id===NEW_TAB?{fresh:false}:{files:opened.filter(f=>keyOf(f)!==id)}
  go(id===current?closeTarget(order,id,current):current,more)
 }
 const mounted=new Set([current,leaving?.key])
 const directory=<div className="cs-library cs-asset-library"><div className="asset-shelf-panel" data-variant="shelf">
    <div className="asset-shelf-items" aria-label={t('chat.assetShelf.sources')}>
     {shelfSections(files,f=>f.at).map(s=><section key={s.source??'none'} className="cs-source-section">
      <div className="cs-log-head"><strong>{replyTime(s.source)??t('chat.workbar.earlier')}</strong><small>{s.rows.length}</small></div>
      <div className="cs-row-group">{s.rows.map(f=><Row key={f.key} file={f}/>)}</div></section>)}
     {note&&<p role={error||failed?'alert':'status'} data-bot-shelf-empty="assets">{note}</p>}
    </div>
    {page&&(page.nextCursor||trail.length>1)&&<div className="pbot-history-controls">
     <button type="button" className="ui-btn ui-btn--sm" disabled={trail.length<2} onClick={()=>setTrail(v=>v.slice(0,-1))}>{t('botInspector.archiveNewer')}</button>
     <button type="button" className="ui-btn ui-btn--sm" disabled={!page.nextCursor} onClick={()=>{if(page.nextCursor)setTrail(v=>[...v,page.nextCursor])}}>{t('botInspector.archiveOlder')}</button></div>}
   </div></div>
 return <>
  {hosts.strip(<ShelfAssetCategories value={current===DIR_TAB?filter:null} shown={hosts.shown} onPick={f=>{setFilter(f);go(null,{filter:f})}}/>)}
  {hosts.actions(<button type="button" className="ui-btn ui-btn--sm ui-btn--icon ui-btn--ghost cs-refresh" data-shelf-refresh="" aria-label={t('chat.assetShelf.refresh')}
   data-tip={t('chat.assetShelf.refresh')} hidden={!hosts.shown||current!==DIR_TAB} onClick={()=>reload()}><RefreshIcon size={14}/></button>)}
  <ShelfTabStrip name="assets" label={t('chat.shelf.assets')} idBase={idBase} selected={current} onSelect={id=>go(id)} onClose={close}
   onReorder={ids=>set({files:sortByKeys(opened,keyOf,splitAssetOrder(ids).fileKeys)})}
   add={cwd?{label:t('chat.shelf.addFile'),run:()=>go(NEW_TAB,{fresh:true})}:undefined}
   tabs={order.map(id=>{
    if(id===DIR_TAB)return{id,label:t('chat.shelf.directory'),fixed:true,noPanel:!mounted.has(id),attrs:{'data-shelf-dir':'assets','data-cs-back':current===DIR_TAB?undefined:''}}
    const name=id===NEW_TAB?t('chat.shelf.newTab'):opened.find(f=>keyOf(f)===id)?.title??''
    return{id,label:name,closeLabel:t('chat.dock.close',{name}),noPanel:!mounted.has(id)}
   })}/>
  <div className="cs-pages">{layer}<div className="cs-pages-body" ref={host}>
   {/* 当前页 + 正在退场的旧页，按键排序（同 ShelfAssetPages：途中折返不挪 DOM） */}
   {[leaving,{key:current,data:file}].filter((e):e is{key:string;data:ProjectFile|null}=>!!e).sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0).map(e=>
    <div key={e.key} className="cs-page cs-asset-page" role="tabpanel" id={panelDomId(idBase,e.key)} aria-labelledby={tabDomId(idBase,e.key)}
     data-cs-page={e.key} data-cs-leaving={e.key===current?undefined:''}>
     {e.data?<ProjectFilePage file={e.data} open={open}/>:e.key===NEW_TAB&&cwd?<ProjectFileStart cwd={cwd} active={hosts.shown&&e.key===current} onOpen={openHere}/>:directory}
    </div>)}
  </div></div>
 </>
}
