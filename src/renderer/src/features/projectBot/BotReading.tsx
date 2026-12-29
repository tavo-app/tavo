// Bot 交付 / 成员回复的阅读视图（2026-12-13）：默认按 Markdown 排版，可切「看原文」。
//
// 交付和回复是成员模型写的，**不可信**：排版固定走 renderMarkdown 的回执策略 ——
// 图片只留文字占位、链接只留文字（网址 / 图片地址作为文字跟在旁边，不吞字）、原文里的 HTML 一律转义，所以塞进 DOM 的这段 HTML
// 不会加载任何东西，也没有能点走的链接。projectBot 里只有这一处往 DOM 塞 HTML（BotReading.test.mjs 钉着）。
// 两个视图都直接由 text 算出来，切来切去只换显示、不换内容。
// 篇幅：依赖上游把文本限在 PLAN_RUN_TEXT_LIMIT 16384 字以内（src/shared/botCoordinatorPlan.ts）；
// 渲染器对病态输入只保证不卡死、不保证 16K 以上也快。
import {useEffect,useRef,useState} from 'react'
import {useT} from '../../i18n'
import {renderMarkdown,bindCodeCopy} from '../editor/markdown'
import '../editor/editor.css'
import '../agentChat/agentChat.css'

type Props={text:string;label?:string;source?:boolean}

/** source：给「看原文 / 看排版」切换按钮。只截了一段的节选不给（切过去看到的也只是半截）。 */
export function BotReading(props:Props){
 const [raw,setRaw]=useState(false)
 return <BotReadingView {...props} raw={raw} onToggle={()=>setRaw(v=>!v)}/>
}

/** 无状态的那一半（测试直接给 raw 渲染）。 */
export function BotReadingView({text,label,source=false,raw,onToggle}:Props&{raw:boolean;onToggle:()=>void}){
 const t=useT(),ref=useRef<HTMLDivElement>(null),showRaw=source&&raw
 // 代码块右上角的复制只是写剪贴板。放在对话列表里时 MessageList 已经在整个列表上委托了，再挂一次会复制两遍
 useEffect(()=>ref.current?.closest('.ac-messages')?undefined:bindCodeCopy(ref.current),[])
 return <div className="pbot-reading" ref={ref} data-reading-mode={showRaw?'source':'formatted'}>
  {(label||source)&&<div className="pbot-reading-head">{label&&<small className="pbot-reading-label" dir="auto">{label}</small>}{source&&
   <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-reading-source onClick={onToggle}>{t(showRaw?'teamUi.bot.read.formatted':'teamUi.bot.read.source')}</button>}</div>}
  {showRaw?<pre className="pbot-reading-raw" dir="auto" data-reading-raw>{text}</pre>:
   <div className="pbot-md ac-md md-view" dir="auto" data-bot-markdown dangerouslySetInnerHTML={{__html:renderMarkdown(text,'',{policy:'receipt'})}}/>}
 </div>
}
