// OMP print-mode JSONL: incrementals in assistantMessageEvent, authoritative messages in agent_end.
// Do not surface stdout, reasoning blocks, tool payloads, session headers or model configuration.
const clean=(s:unknown):s is string=>typeof s==='string'&&s.length<=131072&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s)
const tool=(s:unknown)=>typeof s==='string' && /tool|function_call/i.test(s)
type Msg={role?:string;stopReason?:string;content?:{type?:string;text?:unknown}[]}
export function createOmpTextStream(publish:(body:string)=>void) {
 let rest='',body='',answer:string|undefined,bad=false
 function handle(raw:string){
  if(!raw.trim())return
  const v=JSON.parse(raw),e=v?.assistantMessageEvent
  const ms:Msg[]=[v?.message,e?.partial,...(Array.isArray(v?.messages)?v.messages:[])].filter(Boolean)
  if(tool(v?.type)||tool(e?.type)||ms.some(m=>tool(m.role)||Array.isArray(m.content)&&m.content.some(x=>tool(x?.type))))throw Error()
  if(v?.type==='message_update'&&e?.type==='text_delta'){
   if(answer!==undefined||!clean(e.delta)||body.length+e.delta.length>131072)throw Error()
   if(e.delta){body+=e.delta;publish(body)}
  }
  if(v?.type==='agent_end'){
   const m:Msg|undefined=Array.isArray(v.messages)?v.messages.at(-1):undefined
   if(answer!==undefined||m?.role!=='assistant'||!['stop','length'].includes(m.stopReason??'')||!Array.isArray(m.content))throw Error()
   const parts=m.content.filter(x=>x?.type==='text');if(!parts.length||!parts.every(x=>clean(x.text)))throw Error()
   const text=parts.map(x=>x.text).join('\n');if(!clean(text)||!text.trim())throw Error()
   answer=text.trim()
  }
 }
 function push(chunk:string){
  if(bad)return 'invalid text stream'
  try{rest+=chunk;let i;while((i=rest.indexOf('\n'))>=0){const s=rest.slice(0,i);rest=rest.slice(i+1);handle(s)}}catch{bad=true}
  return bad?'invalid text stream':null
 }
 return {push,final(_stdout:string){
  if(rest){const tail=rest;rest='';try{handle(tail)}catch{bad=true}}
  if(bad||answer===undefined)throw Error('incomplete text stream')
  return {text:answer}
 }}
}
