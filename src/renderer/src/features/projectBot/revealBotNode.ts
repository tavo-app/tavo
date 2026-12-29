import type {ViewMode} from '../../store/canvas/types'
// Fitting the underlying viewport is insufficient when the source chat owns the maximized
// layer. Keep the user's viewing mode but make the *destination* the visible, editable node.
export function revealBotNode(mode:ViewMode,wasMaximized:boolean,frameId:string,nodeId:string,ports:{
  fit:(frameId:string,nodeId:string)=>void;maximize:(frameId:string,nodeId:string)=>void
}):void {
  if(mode!=='canvas')return
  ports.fit(frameId,nodeId)
  if(wasMaximized)ports.maximize(frameId,nodeId)
}
