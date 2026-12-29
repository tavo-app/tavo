// Small, closed task-local format. Used by the form, Electron and the standalone native hook.
// No IO, provider calls, executable expressions, coercion, inferred defaults or JSON repair.
const types = new Set(['string','number','boolean'])
const safeName = s => s.length <= 40 && /^[\p{L}_][\p{L}\p{N}_-]*$/u.test(s)
const safeLabel = s => safeName(s) ? s : undefined
const literal = v => v === null || typeof v === 'boolean' ||
  (typeof v === 'string' && v.length <= 80 && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(v))
const kind = v => v === null ? 'null' : typeof v
const issue = (code,field,expected) => ({code,...(field === undefined ? {} : {field}),...(expected === undefined ? {} : {expected})})
function parseObject(source) {
 let obj
 try { obj=JSON.parse(source) } catch {
   return {issue:issue(/(?:^|[\r\n])[ \t]*```/u.test(source)?'fence':'json')}
 }
 if (obj===null || typeof obj!=='object' || Array.isArray(obj)) return {issue:issue('object')}
 // JSON.parse validates syntax, but uses last-key-wins. Inspect only names at depth 1;
 // nested values are never valid task fields. Decode escaped keys before comparing.
 let depth=0
 const tokens=/"(?:\\[\s\S]|[^"\\])*"|[{}\[\]]/g,colon=/[ \r\n\t]*:/y,seen=new Set()
 for (let m;(m=tokens.exec(source));) {
   const s=m[0]
   if(s==='{'||s==='[')depth++
   else if(s==='}'||s===']')depth--
   else if(depth===1){
     colon.lastIndex=tokens.lastIndex
     if(!colon.test(source))continue
     const key=JSON.parse(s)
     if(seen.has(key))return {issue:issue('duplicate',safeLabel(key))}
     seen.add(key)
   }
 }
 return {obj}
}
export function readContract(source) {
 if(typeof source!=='string'||source.length>4096)return {issue:issue('declaration')}
 const parsed=parseObject(source)
 if(parsed.issue)return parsed
 const fields=Object.entries(parsed.obj)
 if(!fields.length||fields.length>12)return {issue:issue('declaration')}
 for(const [name,rule] of fields){
   if(!safeName(name)||['__proto__','prototype','constructor'].includes(name))return {issue:issue('name',safeLabel(name))}
   if(!types.has(rule)&&!(Array.isArray(rule)&&rule.length>0&&rule.length<=12&&rule.every(literal)&&new Set(rule).size===rule.length))
     return {issue:issue('rule',name)}
 }
 return {canonical:JSON.stringify(parsed.obj),fields:parsed.obj}
}
export function checkDelivery(source,declaration) {
 const rules=readContract(declaration)
 if(rules.issue)return {pass:false,issues:[rules.issue]}
 if(typeof source!=='string'||source.length>16384)return {pass:false,issues:[issue('json')]}
 const parsed=parseObject(source)
 if(parsed.issue)return {pass:false,issues:[parsed.issue]}
 const obj=parsed.obj,issues=[]
 for(const [key,rule] of Object.entries(rules.fields)){
   if(!Object.hasOwn(obj,key))issues.push(issue('missing',key))
   else{
     const value=obj[key]
     if(Array.isArray(rule)){
       if(!rule.includes(value))issues.push(issue(rule.some(v=>kind(v)===kind(value))?'value':'type',key,JSON.stringify(rule)))
     }else if(kind(value)!==rule||(rule==='number'&&!Number.isFinite(value)))issues.push(issue('type',key,rule))
   }
 }
 for(const key of Object.keys(obj)){
   if(issues.length>=13)break // bounded projection; the raw delivery is always preserved separately.
   if(!Object.hasOwn(rules.fields,key))issues.push(issue('extra',safeLabel(key)))
 }
 return {pass:issues.length===0,issues}
}
