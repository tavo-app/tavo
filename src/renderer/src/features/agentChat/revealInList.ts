// 对话列表里「把一个元素带回视口」的一处（原在 ReturnedImages.tsx，Task 9 远程子任务卡的跳转也要用，挪出来免得卡片为它拖进整套图片模块）。
import { layoutScale } from './questionIndex'

/** 把一个元素带回它所在对话列表的视口里。只动列表自己的 scrollTop —— scrollIntoView 会把能滚的祖先（画布外壳）一起滚走（App.tsx 那段「程序性滚动」的教训）。
 *  getBoundingClientRect 是屏幕像素、scrollTop 是列表自己的 CSS 像素，画布缩放过时按 layoutScale 换算。 */
const REVEAL_GAP=12
export function revealInList(el:HTMLElement):void{
 const list=el.closest<HTMLElement>('.ac-messages')
 if(!list)return
 const box=list.getBoundingClientRect(),r=el.getBoundingClientRect(),scale=layoutScale(box.width,list.offsetWidth)
 if(r.top<box.top)list.scrollTop-=(box.top-r.top)/scale+REVEAL_GAP
 else if(r.bottom>box.bottom)list.scrollTop+=(r.bottom-box.bottom)/scale+REVEAL_GAP
}
