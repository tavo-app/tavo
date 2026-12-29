import type { UsageQuery, UsageSnapshot } from '../../../../shared/usage.ts'
import { locale, t } from '../../i18n.ts'
export type ReportPeriod = 'week' | 'month'
export function reportRange(period:ReportPeriod, now=new Date()):UsageQuery {
 const start=new Date(now.getFullYear(),now.getMonth(),now.getDate())
 if(period==='month')start.setDate(1)
 else start.setDate(start.getDate()-(start.getDay()+6)%7)
 return {from:start.getTime(),to:now.getTime()+1}
}
const number=(n:number):string=>new Intl.NumberFormat('en-US',{maximumFractionDigits:0}).format(n)
const date=(n:number):string=>new Date(n).toLocaleDateString(locale(),{year:'numeric',month:'2-digit',day:'2-digit'})
export interface ReceiptContent { totalLabel?:string; sectionLabel?:string; highlights?:[string,string][]; title:string; dates:string; total:string; rows:[string,string][]; projects:[string,string][]; notes:string[]; text:string }
export function receiptContent(period:ReportPeriod,range:UsageQuery,data:UsageSnapshot):ReceiptContent {
 const s=data.summary
 const unknown=t('panels.usage.unknown')
 const title=period==='week'?t('panels.receipt.weekTitle'):t('panels.receipt.monthTitle')
 const dates=`${date(range.from)} — ${date(range.to-1)} · ${t('panels.receipt.toDate')}`
 const total=s.known?number(s.tokens):'—'
 const rows:[string,string][]=[[t('panels.receipt.inputToken'),s.known?number(s.input):unknown],[t('panels.receipt.outputToken'),s.known?number(s.output):unknown],[t('panels.receipt.cacheRead'),s.cacheKnown?number(s.cacheRead):unknown],[t('panels.receipt.daysSessions'),data.activity?t('panels.receipt.daysSessionsVal',{days:data.activity.days,sessions:data.activity.sessions}):unknown],[t('panels.receipt.roundsMetered'),`${s.rounds} / ${s.known}`],[t('panels.receipt.recordedCost'),s.costKnown?`$${s.costUsd.toFixed(4)}`:unknown]]
 const projects:[string,string][]=data.projects.slice(0,3).map((p,i)=>[`${String(i+1).padStart(2,'0')}  ${Array.from(p.name).slice(0,16).join('')}`,p.summary.known?number(p.summary.tokens):unknown])
 const notes=[t('panels.receipt.noteMeter',{known:s.known,rounds:s.rounds,costKnown:s.costKnown}),range.from<data.retainedFrom?t('panels.receipt.noteIncomplete'):t('panels.receipt.noteOnly'),t('panels.receipt.noteCache'),t('panels.receipt.noteCost')]
 const text=[`TAVO / ${title}`,dates,t('panels.receipt.recordedToken',{total}),...rows.map(([k,v])=>t('panels.receipt.kv',{k,v})),t('panels.receipt.top3'),...projects.map(([k,v])=>t('panels.receipt.kv',{k,v})),...notes].join('\n')
 return {title,dates,total,rows,projects,notes,text}
}
const escape=(s:string):string=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!))
/** 纸内文字可用宽度（x 从 32 到 408）。 */
export const NOTE_WIDTH=376
const wide=(ch:string):boolean=>/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(ch)
/** 估算等宽字体下一段文字的像素宽。 */
export const monoWidth=(s:string,size:number):number=>Array.from(s).reduce((w,ch)=>w+(wide(ch)?1:0.6)*size,0)
/** 按宽度折行：拉丁文按空格断，单词本身超宽或中日韩文字按字断。 */
export function wrapMono(s:string,size:number,max:number):string[] {
 const out:string[]=[];let cur=''
 const push=(piece:string)=>{
  if(monoWidth(cur+piece,size)<=max){cur+=piece;return}
  if(cur.trim()){out.push(cur.trimEnd());cur=''}
  piece=piece.trimStart()
  for(const ch of Array.from(piece)){if(monoWidth(cur+ch,size)>max&&cur){out.push(cur);cur=''}cur+=ch}
 }
 for(const tok of s.match(/\s*[^\s\u2e80-\u9fff\uac00-\ud7a3\uff00-\uffef]+|\s*[\u2e80-\u9fff\uac00-\ud7a3\uff00-\uffef]/g)??[])push(tok)
 if(cur.trim())out.push(cur.trimEnd())
 return out
}
export function receiptSvg(c:ReceiptContent):string {
 const label=(s:string,x:number,y:number,size=12,color='#68645d',anchor='start',weight=400)=>`<text x="${x}" y="${y}" font-size="${size}" fill="${color}" text-anchor="${anchor}" font-weight="${weight}">${escape(s)}</text>`
 const line=(y:number)=>`<path d="M32 ${y}H408" stroke="#c9c3b7" stroke-dasharray="4 5"/>`
 // 备注兜底折行（等宽字体：拉丁约 0.6em、中日韩 1em；纸内可用 376px）。原来超长的英文备注直接冲出纸边。
 // **纸高不许变**：主进程 usage:receipt 只收 880×1600 / 880×1920 两种 PNG（src/main/usage/index.ts）。
 // 所以折出来超过 4 行时只在原来的空间里收紧行距；词典里的备注由 receiptWrap.test.ts 钉成每条一行，正常走不到这里。
 const noteLines=c.notes.flatMap(s=>wrapMono(s,10,NOTE_WIDTH))
 const noteStep=noteLines.length<=4?20:Math.max(12,72/(noteLines.length-1))
 const hl=c.highlights?160:0, extra=hl, height=800+extra
 const highlights=c.highlights?label(t('panels.receipt.highlights'),32,638,10)+c.highlights.map(([title,meta],i)=>label(title,32,663+i*35,12,'#282720')+label(meta,32,678+i*35,9)).join('')+line(770):''
 const teeth=Array.from({length:44},(_,i)=>`${440-i*10-5},${793+extra} ${440-i*10-10},${786+extra}`).join(' ')
 return `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="${height}" viewBox="0 0 440 ${height}" role="img" aria-label="${escape(c.title)}"><polygon points="0,0 440,0 440,${786+extra} ${teeth}" fill="#f7f3e9"/><g font-family="ui-monospace, SFMono-Regular, Menlo, monospace, sans-serif">${label('T A V O',32,43,15,'#282720','start',700)}${label(c.highlights?'OUTCOME RECEIPT':'USAGE RECEIPT',408,43,10,'#777269','end')}${line(64)}${label(c.title,220,103,22,'#282720','middle',600)}${label(c.dates,220,129,11,'#68645d','middle')}${label(c.totalLabel??t('panels.receipt.totalLabel'),220,177,11,'#68645d','middle')}${label(c.total,220,224,c.total.length>12?32:44,'#292a24','middle',700)}${label(t('panels.receipt.tagline'),220,252,11,'#777269','middle')}${line(276)}${c.rows.map(([k,v],i)=>label(k,32,307+i*30)+label(v,408,307+i*30,13,'#282720','end',500)).join('')}${line(477)}${label(c.sectionLabel??t('panels.receipt.projectsLabel'),32,505,10,'#68645d')}${c.projects.length?c.projects.map(([k,v],i)=>label(k,32,533+i*27,12,'#282720')+label(v,408,533+i*27,12,'#282720','end')).join(''):label(t('panels.receipt.noRecords'),32,539)}${line(610)}${highlights}${noteLines.map((s,i)=>label(s,32,636+hl+i*noteStep,10)).join('')}<g fill="#595c4c">${Array.from({length:65},(_,i)=>`<rect x="${91+i*4}" y="${726+extra}" width="${i%3===0?3:1}" height="20"/>`).join('')}</g>${label('LOCAL ONLY · MADE WITH TAVO',220,766+extra,9,'#777269','middle')}</g></svg>`
}
export async function receiptPng(svg:string):Promise<string> {
 const image=new Image()
 image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)
 await image.decode()
 const canvas=document.createElement('canvas');canvas.width=image.width*2;canvas.height=image.height*2
 const context=canvas.getContext('2d');if(!context)throw new Error(t('panels.receipt.canvasUnavailable'))
 context.drawImage(image,0,0,canvas.width,canvas.height)
 return canvas.toDataURL('image/png')
}
