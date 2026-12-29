// Rendering preview only. Even an approved and visible memory is never a composer value,
// attachment, retry argument or part of the provider payload.
import { Fragment, useEffect, useId, useRef, useState } from 'react'
import type { BotConversationKey } from '../../../../shared/botConversation'
import type { BotMemoryReference, BotMemoryPointer, BotMemorySource } from '../../../../shared/botMemory'
import { localeOf, type Lang, type T } from '../../../../shared/i18n'
import { useT, useLang } from '../../i18n'
import { CloseIcon } from '../../ui/Icons'
import { matchMemoryPointer } from './conversationDrafts'
import './botMemory.css'

// 旧版 Bot 经验引用（草稿里已有的本机引用）的来源明细。原在 BotMemoryPanel（统一记忆第一期 Task 7 起右挂「记忆」页换成 MemoryPage，那个面板删了），
// 只剩这里用，搬过来
const shortDate=(n:number,lang:Lang)=>new Intl.DateTimeFormat(localeOf(lang),{dateStyle:'medium'}).format(n)
export function MemorySource({source:s,t,lang}:{source:BotMemorySource;t:T;lang:Lang}) {
  const date=new Date(s.acceptedAt),locale=localeOf(lang)
  const fields=[
    ['projectBotMemory.conversation',s.conversationId],['projectBotMemory.revision',s.revision],
    ['projectBotMemory.run',s.runId],['projectBotMemory.delivery',s.deliveryId],
    ['projectBotMemory.sequence',String(s.deliverySeq)]
  ] as const
  return <details className="pbot-memory-source" data-bot-memory-source>
    <summary>{t('projectBotMemory.source',{date:shortDate(s.acceptedAt,lang)})}</summary>
    <dl>{fields.map(([key,value])=><Fragment key={key}><dt>{t(key)}</dt><dd><code>{value}</code></dd></Fragment>)}
      <dt>{t('projectBotMemory.acceptedAt')}</dt><dd><time dateTime={date.toISOString()}>{date.toLocaleString(locale)}</time></dd></dl>
  </details>
}

type Owned = { key:readonly BotMemoryPointer[]; epoch:number; rows:readonly (BotMemoryReference|null)[] }
type Notice = 'draftCopied'|'draftCopyFailed'
const button='ui-btn ui-btn--sm ui-btn--ghost'
export function BotDraftMemory({conversation,selections,onRemove}:{conversation:BotConversationKey;
  selections:readonly BotMemoryPointer[];onRemove:(id:string)=>void}) {
  const t=useT(),lang=useLang(),[epoch,setEpoch]=useState(0),[display,setDisplay]=useState<Owned|null>(null)
  const disclosure=useId()
  const [pending,setPending]=useState<BotMemoryPointer|null>(null),[notice,setNotice]=useState<{id:string;kind:Notice}|null>(null)
  const alive=useRef(false), generation=useRef(0), current=useRef(selections), copying=useRef(false)
  current.current=selections
  function reload() { ++generation.current; setNotice(null); setEpoch(e=>e+1) }
  useEffect(()=>{
    alive.current=true
    // 旧经验已不能在界面上改（统一记忆第一期起右挂「记忆」页是新库），不再有 botMemory:changed；回到窗口时照旧重核一次
    window.addEventListener('focus',reload)
    return ()=>{alive.current=false;window.removeEventListener('focus',reload);++generation.current}
  },[conversation])
  async function lookup(ref:BotMemoryPointer) {
    const r=await window.api.projectBots.referenceMemory(conversation,ref.id)
    return r.ok&&matchMemoryPointer(ref,r.value)?r.value:null
  }
  useEffect(()=>{
    let active=true
    void Promise.all(selections.map(ref=>lookup(ref).catch(()=>null))).then(rows=>{
      if(active)setDisplay({key:selections,epoch,rows})
    })
    return ()=>{active=false}
  },[conversation,selections,epoch])
  const valid=display?.key===selections&&display.epoch===epoch?display.rows:null

  async function copy(pointer:BotMemoryPointer) {
    if(copying.current)return
    copying.current=true;setPending(pointer);setNotice(null)
    const turn=generation.current
    const stillHere=()=>alive.current&&turn===generation.current&&current.current.some(r=>matchMemoryPointer(pointer,r))
    try{
      // Never copy pixels/text from the cached view; fetch the verified row immediately
      // before the local clipboard operation. There is no fallback for stale/forgotten data.
      const row=await lookup(pointer)
      if(!stillHere())return
      if(!row){reload();return}
      await window.api.clipboard.writeText(t('botInspector.reference',{fact:row.fact,scope:row.scope}))
      if(stillHere())setNotice({id:pointer.id,kind:'draftCopied'})
    }catch{if(stillHere())setNotice({id:pointer.id,kind:'draftCopyFailed'})}
    finally{copying.current=false;if(alive.current)setPending(null)}
  }

  return <section className="pbot-draft-memory" data-bot-draft-memory aria-label={t('projectBotMemory.draftLabel')}>
    <div className="pbot-memory-muted pbot-draft-memory-label">{t('projectBotMemory.draftLabel')}</div>
    <ul>{selections.map((ref,i)=>{
      const item=valid?.[i]
      return <li key={ref.id} data-bot-draft-reference={ref.id} data-state={!valid?'checking':item?'available':'unavailable'}>
        <details className="pbot-draft-disclosure" name={disclosure}>
          <summary>{item?<><span className="pbot-draft-summary-fact">{item.fact}</span>
            <span className="pbot-draft-summary-title">{t('projectBotMemory.fact')}</span></>:
            t(valid?'projectBotMemory.draftUnavailable':'projectBotMemory.draftChecking')}</summary>
          {item?<div className="pbot-draft-detail">
            <p className="pbot-draft-fact">{item.fact}</p>
            <p className="pbot-memory-scope"><span>{t('projectBotMemory.scope')}</span> {item.scope}</p>
            <p data-bot-draft-memory-origin className="pbot-draft-origin">
              <span>{t('projectBotMemory.draftOrigin')}</span> <strong>{item.sourceTitle}</strong>
            </p>
            <MemorySource source={item.source} lang={lang} t={t}/>
            <div className="pbot-memory-actions">
              <button type="button" className={button} disabled={!!pending} onClick={()=>void copy(ref)}
                data-bot-draft-memory-copy>{t('projectBotMemory.draftCopy')}</button>
              {notice?.id===ref.id&&<small role="status" data-bot-draft-copy-status>{t(`projectBotMemory.${notice.kind}`)}</small>}
            </div>
          </div>:<div className="pbot-draft-detail">
            <p className="pbot-memory-muted">{t('projectBotMemory.draftUnavailableHint')}</p>
            <button type="button" className={button} onClick={reload} disabled={!valid}>{t('projectBotMemory.refresh')}</button>
          </div>}
        </details>
        <button type="button" className={button} aria-label={t('projectBotMemory.draftRemove')}
          data-bot-draft-memory-remove onClick={()=>{setNotice(null);onRemove(ref.id)}}><CloseIcon size={14}/></button>
      </li>
    })}</ul>
  </section>
}
