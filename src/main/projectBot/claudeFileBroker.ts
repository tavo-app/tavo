// Ephemeral local MCP, one role and one window only. No filesystem paths or model endpoint.
import http from 'node:http'
import {randomBytes} from 'node:crypto'
import type {FileRole} from '../../shared/botClaudeFile.ts'
import {exact,fileBody,isDigest} from './claudeFileLedger.ts'
const secret=()=>randomBytes(32).toString('hex')
const str={type:'string'}
const props={submit_delivery:{content:str},read_approved:{sha256:str},record_verdict:{sha256:str,vote:{type:'string',enum:['pass','return']},reason:str}}
type Tool=keyof typeof props
const desc:Record<Tool,string>={submit_delivery:'Seal one UTF-8 JSON object as delivery.json.',read_approved:'Read only the human-approved bytes by exact SHA-256.',record_verdict:'Review the version actually read by this inspector.'}
export const roleTools=(r:FileRole):Tool[]=>r==='builder'?['submit_delivery']:['read_approved','record_verdict']
type Ports={role:FileRole;live():boolean;onClaim(principal:string):void;onExit():void;call(n:Tool,a:Record<string,unknown>):Promise<unknown>}
export async function openClaudeRole(p:Ports){
 const ticket=secret(),token=secret();let used=false,busy=false,closed=false,port=0,attempts=0
 const allowed=roleTools(p.role)
 const server=http.createServer({maxHeaderSize:4096,headersTimeout:4000,requestTimeout:5000},async(q,res)=>{
  const send=(s:number,v?:unknown)=>{res.writeHead(s,{'content-type':'application/json','cache-control':'no-store','connection':'close'});res.end(v===undefined?'':JSON.stringify(v))}
  try{
   if(closed||!p.live()||q.headers.host!=='127.0.0.1:'+port||q.socket.remoteAddress!=='127.0.0.1'||q.headers.origin!==undefined||q.headers['sec-fetch-site']!==undefined)return send(403)
   const claim=q.url==='/claim',exit=q.url==='/exit';if(!claim&&!exit&&q.url!=='/mcp')return send(404)
   if(q.headers.authorization!=='Bearer '+(claim?ticket:token)||claim===used)return send(403)
   if(q.method!=='POST')return send(405)
   if(q.headers['content-type']?.split(';')[0]!=='application/json'||++attempts>160)return send(400)
   const chunks:Buffer[]=[];let size=0
   for await(const chunk of q){size+=chunk.length;if(size>60*1024)return send(413);chunks.push(chunk)}
   let b;try{b=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{return send(400)}
   if(!p.live()||closed||claim===used)return send(403)
   if(claim){if(!exact(b,['principal'])||!isDigest(b.principal))return send(400);p.onClaim(b.principal);used=true;return send(200,{token})}
   if(exit){if(!exact(b,[]))return send(400);send(200,{});p.onExit();return}
   if(!b||b.jsonrpc!=='2.0'||typeof b.method!=='string')return send(400)
   if(b.method==='notifications/initialized')return send(202)
   if(!(Number.isSafeInteger(b.id)||typeof b.id==='string'&&b.id.length<=120))return send(400)
   const rpc=(result:unknown)=>send(200,{jsonrpc:'2.0',id:b.id,result}),err=()=>send(200,{jsonrpc:'2.0',id:b.id,error:{code:-32602,message:'Not permitted for this role or version.'}})
   if(b.method==='initialize')return rpc({protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'eas-fixed-delivery',version:'1'}})
   if(b.method==='ping')return rpc({})
   if(b.method==='tools/list')return rpc({tools:allowed.map(name=>({name,description:desc[name],inputSchema:{type:'object',properties:props[name],required:Object.keys(props[name]),additionalProperties:false}}))})
   if(b.method!=='tools/call'||busy)return err()
   const n=b.params?.name as Tool,a=b.params?.arguments
   if(!allowed.includes(n)||!exact(a,Object.keys(props[n])))return err()
   try{
    if(n==='submit_delivery')fileBody(a.content)
    else if(!isDigest(a.sha256)||n==='record_verdict'&&(!['pass','return'].includes(String(a.vote))||typeof a.reason!=='string'||!a.reason.trim()||a.reason.length>400))return err()
    busy=true;const value=await p.call(n,a);return rpc({content:[{type:'text',text:JSON.stringify(value)}]})
   }catch{return err()}finally{busy=false}
  }catch{if(!res.headersSent)send(403)}
 })
 server.maxConnections=8;server.on('clientError',(_e,s)=>s.destroy())
 await new Promise<void>((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',()=>{server.off('error',no);ok()})})
 port=(server.address() as {port:number}).port;server.unref()
 return {url:'http://127.0.0.1:'+port,ticket,close(){closed=true;server.close();server.closeAllConnections()}}
}
