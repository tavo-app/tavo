import {useT} from '../../i18n'
import type {BotQueue} from './botQueue'
/** 输入框上方排着的几句。外观用普通对话那张队列卡（agentChat.css 的 .ac-message-queue） */
export function BotQueueCard({queue,paused,onResume,onCancel}:{queue:BotQueue;paused:boolean;onResume:()=>void;onCancel:(id:string)=>void}):JSX.Element|null{
  const t=useT()
  if(!queue.items.length)return null
  return <div className="ac-message-queue chat-card" data-bot-queue={queue.items.length} aria-label={t('chat.tb.queueAria')}>
    <div className="ac-queue-heading"><span role="status">{t(paused?'chat.tb.queuePaused':'chat.tb.queued')} · {queue.items.length}</span>
      {paused&&<button type="button" className="ac-queue-resume ui-btn ui-btn--sm" data-bot-queue-resume onClick={onResume}>{t('chat.tb.resumeQueue')}</button>}
    </div>
    {queue.items.map((m,i)=>{
      const images=m.extra?.images?.length??0,files=m.extra?.files?.length??0
      return <div className="ac-queue-item" key={m.id}>
        <span className="ac-queue-number">{i+1}</span>
        <span className="ac-queue-text" title={m.text}>{m.text}</span>
        {files?<small>{t('chat.attach.nFiles',{n:images+files})}</small>:images?<small>{t('chat.tb.nImages',{n:images})}</small>:null}
        <button type="button" className="ac-queue-cancel ui-btn ui-btn--sm ui-btn--ghost" aria-label={t('chat.tb.cancelQueuedAria',{n:i+1})} onClick={()=>onCancel(m.id)}>{t('chat.tb.cancel')}</button>
      </div>
    })}
  </div>
}
