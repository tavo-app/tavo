// Pure presentation geometry. Node indices and needs never change. Use exhaustive ordering only for small previews. Long diagrams keep stable topological ranks.
import type {WorkflowNode} from '../../../../shared/botWorkflow.ts'
import {draftGraphOrder} from './workflowDraftGraph.ts'

export type DiagramPoint={x:number;y:number}
type Position=DiagramPoint&{h:number}
type Edge={from:number;to:number}
type PlottedEdge=Edge&{start:DiagramPoint;end:DiagramPoint;points:DiagramPoint[];pair?:number;handle:DiagramPoint}
const pt=(x:number,y:number):DiagramPoint=>({x,y})
const span=(a:number,b:number,c:number)=>c>=Math.min(a,b)&&c<=Math.max(a,b)
const side=(a:DiagramPoint,b:DiagramPoint,c:DiagramPoint)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)
const on=(a:DiagramPoint,b:DiagramPoint,c:DiagramPoint)=>side(a,b,c)===0&&span(a.x,b.x,c.x)&&span(a.y,b.y,c.y)
/** Touching, collinear overlap and crossing are all ambiguous connections. */
export function segmentsMeet(a:DiagramPoint,b:DiagramPoint,c:DiagramPoint,d:DiagramPoint):boolean{
 return side(a,b,c)*side(a,b,d)<0&&side(c,d,a)*side(c,d,b)<0||on(a,b,c)||on(a,b,d)||on(c,d,a)||on(c,d,b)
}
const segments=(a:readonly DiagramPoint[])=>a.slice(1).map((p,i)=>[a[i],p] as const)
const meets=(a:readonly DiagramPoint[],b:readonly DiagramPoint[])=>segments(a).some(([p,q])=>segments(b).some(([r,s])=>segmentsMeet(p,q,r,s)))
const box=(x:number,y:number,w:number,h:number)=>[pt(x,y),pt(x+w,y),pt(x+w,y+h),pt(x,y+h),pt(x,y)]
const length=(points:DiagramPoint[])=>segments(points).reduce((n,[p,q])=>n+Math.hypot(p.x-q.x,p.y-q.y),0)

export function workflowLanes(nodes:WorkflowNode[]):number[][]{
 const order=draftGraphOrder(nodes)
 if(!order)return nodes.length?[nodes.map((_,i)=>i)]:[]
 const level:number[]=[],lanes:number[][]=[]
 for(const i of order){
  const depth=nodes[i].needs.reduce((n,j)=>Math.max(n,level[j]+1),0)
  level[i]=depth;(lanes[depth]??=[]).push(i)
 }
 return lanes
}
function* perms(row:number[]):Generator<number[]>{
 if(row.length<2){yield row;return}
 for(const i of row)for(const rest of perms(row.filter(n=>n!==i)))yield [i,...rest]
}
/** Enumerate small ranks: minimize inversions before stretch. Stable ties keep original siblings in order. */
function arrange(rows:number[][],links:Edge[]):number[][]{
 if(links.length>24||rows.reduce((sum,r)=>sum+r.length,0)>6||rows.length<2||rows.every(r=>r.length<=1))return rows
 const rank=new Map(rows.flatMap((r,i)=>r.map(n=>[n,i] as const)))
 const neighbors=links.filter(e=>e.from>=0&&rank.get(e.to)===rank.get(e.from)!+1)
 const compare=neighbors.flatMap((e,i)=>neighbors.slice(i+1).filter(f=>rank.get(e.from)===rank.get(f.from)&&e.from!==f.from&&e.to!==f.to).map(f=>[e,f]))
 let best=Infinity,result=rows
 const x:number[]=[],picked:number[][]=[]
 function visit(r:number){
  if(r===rows.length){
   let score=0
   for(const [e,f] of compare)if((x[e.from]-x[f.from])*(x[e.to]-x[f.to])<0)score+=1000
   for(const e of links)if(e.from>=0)score+=Math.abs(x[e.from]-x[e.to])
   if(score<best){best=score;result=picked.slice()}
   return
  }
  for(const row of perms(rows[r])){picked[r]=row;row.forEach((n,i)=>x[n]=2*i-row.length+1);visit(r+1)}
 }
 visit(0);return result
}
function middleHandle(points:DiagramPoint[],used:DiagramPoint[]){
 const dist=length(points)
 function at(s:number){for(const [p,q] of segments(points)){const n=Math.hypot(q.x-p.x,q.y-p.y);if(n&&s<=n)return pt(p.x+(q.x-p.x)*s/n,p.y+(q.y-p.y)*s/n);s-=n}return points[points.length-1]}
 const candidates=[.5,.37,.63,.26,.74].map(r=>at(r*dist))
 const separation=(p:DiagramPoint)=>Math.min(...used.map(q=>Math.max(Math.abs(q.x-p.x),Math.abs(q.y-p.y))))
 return candidates.find(p=>separation(p)>=25)??candidates.reduce((a,b)=>separation(b)>separation(a)?b:a)
}
export function layoutWorkflow(nodes:WorkflowNode[]){
 const links:Edge[]=nodes.flatMap((n,to)=>(n.needs.length?n.needs:[-1]).filter(from=>from===-1||nodes[from]).map(from=>({from,to})))
 const rows=arrange(workflowLanes(nodes),links),rank:Record<number,number>={[-1]:-1}
 rows.forEach((r,i)=>r.forEach(n=>rank[n]=i))
 const wide=Math.max(1,...rows.map(r=>r.length)),cw=wide>=3?136:148,nh=48
 const gapX=26,stepY=110,first=91
 const long=(e:Edge)=>rank[e.to]-rank[e.from]>1
 const longCount=links.filter(long).length
 const sideMargin=longCount?32+Math.min(4,longCount)*12:14
 const w=Math.max(200,wide*cw+(wide-1)*gapX+2*sideMargin),h=nodes.length?first+(rows.length-1)*stepY+nh+16:62
 const pos:Record<number,Position>={[-1]:{x:w/2,y:6,h:36}}
 rows.forEach((row,k)=>row.forEach((n,i)=>{pos[n]={x:w/2+(i-(row.length-1)/2)*(cw+gapX),y:first+k*stepY,h:nh}}))
 const laneSide=(e:Edge)=>pos[e.from].x+pos[e.to].x<w?-1:1
 const port=(e:Edge,out:boolean)=>{
  const id=out?e.from:e.to,far=(l:Edge)=>pos[out?l.to:l.from].x
  const ord=(l:Edge)=>long(l)?laneSide(l)*w+far(l):far(l)
  const siblings=links.filter(l=>(out?l.from:l.to)===id).sort((a,b)=>ord(a)-ord(b)||a.from-b.from||a.to-b.to)
  return pt(pos[id].x+(siblings.indexOf(e)-(siblings.length-1)/2)*22,pos[id].y+(out?pos[id].h:-3))
 }
 const edges=links.map(e=>({...e,start:port(e,true),end:port(e,false)})).sort((a,b)=>Number(long(a))-Number(long(b))||a.from-b.from||a.to-b.to)
 const cards=Object.entries(pos).map(([id,p])=>({id:Number(id),outline:box(p.x-cw/2-2,p.y-2,cw+4,p.h+4)}))
 const occupied:DiagramPoint[][]=[],handles:DiagramPoint[]=[],routed:PlottedEdge[]=[]
 // Reserve both port neighborhoods upfront so a later numbered endpoint cannot obscure a visible line.
 const ports=edges.flatMap(e=>[e.start,e.end].map((p,i)=>({p,outline:box(p.x-9,p.y+(i===0?1:-17),18,16)})))
 let serial=0
 for(const e of edges){
  const {start:a,end:b}=e
  const top=pt(a.x,a.y+19),bottom=pt(b.x,b.y-19)
  const candidates:DiagramPoint[][]=[]
  if(!long(e))candidates.push([a,top,bottom,b])
  else {
   // Try a direct diagonal, then left and right perimeter tracks. Only accept collision-free routes.
   candidates.push([a,top,bottom,b])
   for(const side of [laneSide(e),-laneSide(e)])for(let i=0;i<Math.min(longCount,5);i++){
    const x=side===-1?sideMargin-16-i*12:w-sideMargin+16+i*12
    candidates.push([a,top,pt(x,top.y+8),pt(x,bottom.y-8),bottom,b])
   }
  }
  const points=candidates.find(path=>!occupied.some(other=>meets(path,other))
   &&!cards.some(r=>r.id!==e.from&&r.id!==e.to&&meets(path,r.outline))
   &&!ports.some(r=>r.p!==a&&r.p!==b&&meets(path,r.outline)))
  if(points){
   const handle=middleHandle(points,handles);occupied.push(points);handles.push(handle);routed.push({...e,points,handle})
  }else routed.push({...e,points:[],pair:++serial,handle:pt(b.x,b.y-9)})
 }
 return {w,h,cw,pos,edges:routed}
}
