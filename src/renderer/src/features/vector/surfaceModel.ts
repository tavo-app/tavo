/** Stable vector surface identity. Slot geometry is presentation, never editor ownership. */
import {projectIdOfFrame} from '../../store/canvas/frameProjectId.ts'

type Frame={id:string;projectId:string|null;parentId?:string|null;nodes:{id:string;component?:{type:string;props?:Record<string,unknown>}}[]}
export type VectorSurfaceContext={key:string;nodeId:string;frameId:string;projectId:string;cwd:string;props?:Record<string,unknown>}
export function vectorSurfaces(frames:Frame[],projects:{id:string;path:string}[]):VectorSurfaceContext[]{
  const seen=new Set<string>(),duplicates=new Set<string>()
  for(const frame of frames)for(const node of frame.nodes)if(node.component?.type==='vector-poc'){
    if(seen.has(node.id))duplicates.add(node.id)
    seen.add(node.id)
  }
  const result:VectorSurfaceContext[]=[]
  for(const frame of frames){
    const projectId=projectIdOfFrame(frames,frame.id),project=projects.find(p=>p.id===projectId)
    if(!projectId||!project)continue
    for(const node of frame.nodes){
      if(node.component?.type!=='vector-poc'||duplicates.has(node.id))continue
      result.push({key:JSON.stringify([projectId,node.id]),nodeId:node.id,frameId:frame.id,projectId,cwd:project.path,props:node.component.props})
    }
  }
  return result
}
export type SlotPlacement={x:number;y:number;width:number;height:number;scaleX:number;scaleY:number}
export function slotPlacement(box:{x:number;y:number;width:number;height:number},origin:{x:number;y:number},width:number,height:number,visible:boolean):SlotPlacement|null{
  if(!visible||![box.x,box.y,box.width,box.height,origin.x,origin.y,width,height].every(Number.isFinite)||width<=0||height<=0||box.width<=0||box.height<=0)return null
  const scaleX=box.width/width,scaleY=box.height/height
  if(scaleX<.001||scaleX>100||scaleY<.001||scaleY>100)return null
  return {x:box.x-origin.x,y:box.y-origin.y,width,height,scaleX,scaleY}
}
