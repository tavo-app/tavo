// Bot 输入框里正文以外的东西：附件、图片引用、创作参考、长文本芯片、@ 菜单、拖放。
// 每一样都是普通对话输入框的同一个 hook（useAttachments / useImageRefs / useComposerPaste / useSlashPicker），这里只负责接到一起。
// 正文仍归面板管（草稿、重发链接都在那边），所以 setText 从外面传进来。
import {useCallback,useMemo,useState,type DragEvent,type RefObject} from 'react'
import {useT} from '../../i18n'
import {useStore} from '../../store'
import {useLatest,useSubscription} from '../../ui/effects'
import {createRetainedState,type RetainedState} from '../../runtime/retainedState'
import {useRecoveryState} from '../../runtime/useRecoveryState'
import {toSentFile} from '../../../../shared/attachments'
import {botAttachKey,type BotSendExtra} from '../../../../shared/botSendExtra'
import {imageRefNames} from '../../../../shared/refTokens'
import {splitUserText} from '../../../../shared/assistantMention'
import type {Turn} from '../../../../shared/chatReduce'
import {useAttachments,type AttachmentItem} from '../agentChat/useAttachments'
import {useImageRefs} from '../agentChat/useImageRefs'
import {useComposerPaste} from '../agentChat/useComposerPaste'
import {useSlashPicker} from '../agentChat/SlashPicker'
import {botCommandCandidates} from '../agentChat/composerCandidates'
import {addChip,dropChip,expandChips,type DictChip} from '../agentChat/chips'
import {hoistCommand,type ImageRefMap} from '../agentChat/imageRefs'
import {insertRefs} from '../agentChat/pasteText'
import {commitComposerInsert} from '../agentChat/composerCaret'
import {bubbleReferences} from '../agentChat/sentRefs'
import {messageSources} from '../agentChat/chipClipboard'
import {registerPathDropTarget} from '../agentChat/attachDropTargets'
import {useComposerDict} from '../agentChat/useComposerDict'
import {insertVoiceAtSelection} from '../voice/voiceTarget'
import type {ComposerInputElement} from '../agentChat/ComposerInput'

/** 没发出去 / 从队列取消时要原样放回输入框的东西 */
export interface BotParts {text:string;chips:DictChip[];items:AttachmentItem[];refs:ImageRefMap}
/** 一句要发的话：text = 记进账本、查重用的原话；extra = 随它带的（shared/botSendExtra.ts） */
export interface BotMessage {text:string;extra?:BotSendExtra;parts:BotParts}

// 面板移出视野就会卸载：没发出去的附件和芯片按对话留在内存里，和草稿文字同寿命（conversationDrafts.ts 也是 32 份）
const kept=new Map<string,RetainedState>(),KEEP_MAX=32
function memoryFor(scope:string):RetainedState{
  const hit=kept.get(scope)
  kept.delete(scope)
  const mem=hit??createRetainedState()
  mem.activate();kept.set(scope,mem)
  // 最久没用的先走，它那几份没发出去的副本一起删；屏幕上同时开不了这么多段，不会轮到开着的
  while(kept.size>KEEP_MAX){const [old,m]=kept.entries().next().value!;kept.delete(old);m.dispose()}
  return mem
}
const NO_TEXT_MAX=200

export function useBotComposer({scope,conversationId,leafId,dir,ownDir,draft,setText,editor,blocked}:{
  scope:string;conversationId:string;leafId:string
  /** 列文件、解析相对路径用的目录 */
  dir:string
  /** 这段对话干活的目录定了没有。没定（还没说第一句）时项目里的文件也复制一份带上：它的工作树还没建，直接引用会指到主目录 */
  ownDir:boolean
  draft:string;setText:(next:string|((cur:string)=>string))=>void
  editor:RefObject<ComposerInputElement>;blocked:boolean
}){
  const t=useT(),memory=useMemo(()=>memoryFor(scope),[scope])
  const [chips,setChips]=useRecoveryState<DictChip[]>('bot:chips:'+scope,NO_CHIPS,memory)
  const cwd=ownDir?dir:dir+'/.worktrees/bot-pending'
  const atts=useAttachments({retainedState:memory,attachKey:botAttachKey(conversationId),cwd,recoveryKey:'bot:'+scope,onAdded:items=>onAdded.current(items)})
  const insertImages=(labels:string[],opts:{focus:boolean}={focus:false}):void=>{
    const el=editor.current,at=insertRefs(el?.value??'',el?.selectionStart??Infinity,el?.selectionEnd??Infinity,labels.map(l=>'@'+l))
    commitComposerInsert(el,setText,at.text,at.caret,opts)
  }
  const images=useImageRefs({retainedState:memory,recoveryKey:'bot:'+scope,items:atts.items,insertRefs:insertImages,text:()=>editor.current?.value??draft})
  const onAdded=useLatest(images.onAdded)
  const only=useMemo(botCommandCandidates,[t]),roles=useStore(s=>s.roles)
  const slash=useSlashPicker(draft,setText,undefined,dir,editor,chips,{only,roles,imageRefs:images.refs,onAddChip:c=>setChips(cur=>addChip(cur,c)),pickedKey:'bot:'+scope,pickedRetained:memory})
  const paste=useComposerPaste({editor:()=>editor.current,setText,chips,setChips,attachments:atts,imageRefs:images,picked:slash.picked,cwd:dir,blocked,onPlaced:slash.dismissAt})
  const usedIds=useMemo(()=>expandChips(draft,chips,false).usedIds,[draft,chips])
  const insertHere=()=>{
    const s=useStore.getState()
    s.setComposerAppend(text=>insertVoiceAtSelection(editor.current,text,setText))
    s.setComposerAddChip(c=>setChips(cur=>addChip(cur,c)),dir)
  }
  const dict=useComposerDict(insertHere)
  useSubscription<[string[]]>(emit=>{registerPathDropTarget(leafId,emit);return ()=>registerPathDropTarget(leafId,null)},paths=>{if(!blocked)void atts.takePaths(paths,'drop')},leafId)

  const [fileDrag,setFileDrag]=useState(false)
  const files=(e:DragEvent)=>!blocked&&e.dataTransfer.types.includes('Files')&&!(e.target as Element|null)?.closest?.('.conversation-shelf')
  // 整个面板都是落点；捕获阶段就收，不然 CodeMirror 会把文本文件读成字插进输入框（AgentChatView 的 viewDrop 同一条）
  const drop={
    onDragOver:(e:DragEvent)=>{if(files(e)){e.preventDefault();setFileDrag(true)}},
    onDragLeave:(e:DragEvent)=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setFileDrag(false)},
    onDropCapture:(e:DragEvent)=>{if(!files(e))return;e.preventDefault();e.stopPropagation();setFileDrag(false);void atts.take([...e.dataTransfer.files],'drop')}
  }

  /** 此刻输入框里的东西合成一句。什么都没有 = null。只看不清 */
  const message=():BotMessage|null=>{
    const typed=hoistCommand(draft.trim(),images.refs.flatMap(r=>imageRefNames(r.n)))
    if(!typed&&!atts.items.length&&!chips.length)return null
    // 一个字没打也能发：账本要一句非空的话，写清楚带了什么
    const text=typed||t('botComposer.attachOnly',{names:[...atts.items.map(a=>a.name),...chips.map(c=>c.label)].join(t('chat.slash.listSep')).slice(0,NO_TEXT_MAX)})
    const {text:body}=expandChips(text,chips,true,images.chips)
    const pics=atts.items.filter(a=>a.kind==='image').map(a=>a.path),docs=atts.items.filter(a=>a.kind!=='image').map(toSentFile)
    const extra:BotSendExtra={...(body!==text?{body}:{}),...(pics.length?{images:pics}:{}),...(docs.length?{files:docs}:{})}
    return {text,...(Object.keys(extra).length?{extra}:{}),parts:{text:typed,chips:[...chips],items:[...atts.items],refs:images.map}}
  }
  /** 这句交出去了：附件标成已发（副本不能删，模型还要读），用掉的芯片收走；正文由面板清 */
  const sent=(m:BotMessage):void=>{
    const gone=new Set(expandChips(m.text,m.parts.chips).usedIds)
    atts.markSent(m.parts.items);atts.clear()
    setChips(cur=>cur.filter(c=>!gone.has(c.id)))
  }
  /** 附件和芯片放回来；正文由面板接在现有内容前面 */
  const restore=(p:BotParts):void=>{
    setChips(cur=>p.chips.reduce((acc,c)=>addChip(acc,c),cur))
    atts.restore(p.items);images.restore(p.refs)
  }
  /** 「重新编辑」：正文已经放进输入框了，把那句带的图片和文件也搬回来 */
  const recall=(text:string,turn:Pick<Turn,'text'|'images'|'files'>|undefined):void=>{
    if(!turn)return
    const sources=messageSources(text,bubbleReferences(splitUserText(turn.text).refs,turn.images,undefined),turn.images,turn.files,dir)
    if(sources.length)paste.put({text,sources},0,text.length)
  }
  const remove=(id:string):void=>{setText(cur=>images.stripFrom(cur,id));atts.remove(id)}
  const pickImage=(id:string):void=>{const l=images.labelOf(id);if(l){insertImages([l],{focus:true});editor.current?.focus()}}
  const dropDictChip=useCallback((id:string)=>setChips(cur=>dropChip(cur,id)),[setChips])
  return {atts,images,chips,usedIds,slash,paste,dict,insertHere,drop,fileDrag,message,sent,restore,recall,remove,pickImage,dropDictChip,
    filled:!!draft.trim()||atts.items.length>0||chips.length>0}
}
const NO_CHIPS:DictChip[]=[]
