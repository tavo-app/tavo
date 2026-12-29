import {imageDimensions} from './chatImageDimensions'
import {BrowserWindow,dialog,shell} from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import {guardChatImageFile} from '../fileAccess/fsGuard'
import {guardedHandle} from '../ipcGuard'
import {createChatImageStore} from './chatImageStore'
import {chatImageName,MAX_IMAGE_BYTES,type ChatImage} from '../../shared/chatImages'
import type {ChatEvent} from '../../shared/agentChat'
import {persistHistoryImages} from '../chatHistory/historyImages'
import {execFile} from 'node:child_process'
import {resolveViewedImage,viewedImageRoots,openableViewedImage,outsideByIdentity,createLinkLedger,viewedPathOf,viewerCommand} from './viewedImage'
import {stagingRoot} from '../attachments/runtime'
import {keyDirFor} from '../attachments/addDirs'
import { t } from '../i18n.ts'
export const chatImageStore=createChatImageStore(guardChatImageFile)
/** 会话出口（session.ts emitEvent）每条事件过一遍。两件事，顺序不能反：
 *  ① CLI 自己看过的本机图片（exec.done.viewedImage，Codex 的 image_view 只报路径）照规矩读进来——只读这段对话的工作目录、
 *    **这段对话自己的**附件子目录（按 attachKey 取，不是整个附件库）、系统临时目录三处，细则与理由在 viewedImage.ts；
 *    这一步同时把 viewedImage 字段去掉，它不出主进程；
 *    没读进来、留了本地链接的，当场在 viewedLinks 里记一笔「它是在哪几处之外」，点开之前要用（见下面 openViewed）；
 *  ② 事件里的内联图片落成图片库里的内容哈希引用。
 *  `chat` 传会话记录（session 的 live.rec）就行，只用它的 cwd 和 attachKey。 */
const viewedLinks=createLinkLedger()
export function persistChatEventImages(e:ChatEvent,chat?:{cwd?:string;attachKey?:string}):ChatEvent {
 e=resolveViewedImage(e,()=>viewedImageRoots({cwd:chat?.cwd,attachments:keyDirFor(stagingRoot(),chat?.attachKey)}),viewedLinks.note)
 if(e.k!=='images'&&e.k!=='exec.done')return e
 if(!e.images?.length)return e
 const result=chatImageStore.persist(e.images)
 return {...e,images:result.images,...(result.failures?{imageNotice:'有 '+result.failures+' 张图片未能保存到本机：'+result.reasons.join('；')+'。请检查磁盘空间或目录权限；不会自动重新生成。'}:{})}
}
export const migrateHistoryImages=(turns:unknown[],preserveFailed=false,previous:unknown[]=[])=>persistHistoryImages(turns,chatImageStore,preserveFailed,previous)
export function registerChatImages():void {
 guardedHandle('chatImages:read',(_e,value:unknown,_original:unknown)=>{
  const im=value as ChatImage
  try{
   if(!chatImageName(im))throw Error('图片引用无效')
   const bytes=chatImageStore.read(im)
   imageDimensions(bytes,im.mimeType)
   // Decoder lives in renderer; bounded two-at-a-time thumbnail jobs, no main-thread bitmap.
   return {ok:true,url:'data:'+im.mimeType+';base64,'+bytes.toString('base64')}
  }catch(e){
   const code=(e as NodeJS.ErrnoException).code
   return {ok:false,error:code==='ENOENT'?'本地原图不存在。可选择已有原文件恢复，不会调用模型。':code==='EACCES'?'图片目录不可读，请检查权限。':e instanceof Error?e.message:'图片读取失败'}
  }
 })
 guardedHandle('chatImages:restore',async(e,value:unknown)=>{
  const im=value as ChatImage
  if(!chatImageName(im))return {ok:false,error:'图片引用无效'}
  const window=BrowserWindow.fromWebContents(e.sender)
  if(!window)return {ok:false,error:'窗口已关闭'}
  const pick=await dialog.showOpenDialog(window,{title:t('dialogs.chatImage.pickTitle'),properties:['openFile'],filters:[{name:t('dialogs.chatImage.filter'),extensions:['png','jpg','jpeg','gif','webp']}]})
  if(pick.canceled||!pick.filePaths[0])return {ok:false,cancelled:true}
  try {
   const file=pick.filePaths[0],stat=fs.statSync(file)
   if(!stat.isFile()||stat.size>MAX_IMAGE_BYTES)throw Error('原文件超出安全大小')
   chatImageStore.restore(im,fs.readFileSync(file))
   return {ok:true}
  }catch(err){return {ok:false,error:err instanceof Error?err.message:'恢复失败'}}
 })
 // 三处之外、没读进对话的那张图，执行行上留了一个本地链接：用户点了才到这里，交给系统的看图程序。三道，顺序别动：
 //  ① openableViewedImage：名字是图片的普通文件才放行（只看名字和 lstat，不读内容）；
 //  ② outsideByIdentity：证明得了它确实不在留链接那段对话的三处之内，才交出去——留链接时只按字面判过「在三处之外」，
 //     同一个文件换个大小写、换个写法、经外面的符号链接绕进来，字面上都在外面。拿来比的是 viewedLinks 里给这个链接记下的那几处
 //     （加系统临时目录）；应用重启之后旧对话里的链接没有记录，只按临时目录判。判断中途走不通也算「证明不了」，不开；
 //  ③ viewerCommand：macOS 上点名用「预览」，不走「按这个文件自己的设置挑程序」；别的系统按扩展名交给默认程序。**真正兜底的是这一道。**
 // 失败只回一个原因代号，界面按语言写话
 guardedHandle('chatImages:openViewed',async(_e,value:unknown)=>{
  const check=await openableViewedImage(viewedPathOf(value))
  if(!check.ok)return {ok:false,reason:check.reason}
  if(!(await outsideByIdentity(check.path,viewedLinks.dirsFor(value))))return {ok:false,reason:'in-scope'}
  const viewer=viewerCommand(process.platform,check.path)
  try{
   if(viewer)await new Promise<void>((resolve,reject)=>execFile(viewer.command,viewer.args,{timeout:10000},err=>err?reject(err):resolve()))
   else if(await shell.openPath(check.path))return {ok:false,reason:'open-failed'}
   return {ok:true}
  }catch{return {ok:false,reason:'open-failed'}}
 })
 guardedHandle('chatImages:folder',()=>{
  const check=guardChatImageFile('0'.repeat(64)+'.png')
  if(!check.ok)return {ok:false,error:check.error}
  try{fs.mkdirSync(path.dirname(check.path),{recursive:true});shell.showItemInFolder(path.dirname(check.path));return {ok:true}}catch{return {ok:false,error:'无法打开图片目录，请检查磁盘和权限'}}
 })
}
