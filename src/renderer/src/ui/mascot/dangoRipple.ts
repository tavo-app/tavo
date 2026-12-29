// Approved v17/R2 drawing, in the original 4-unit cell coordinates. The old grid is a reference,
// not the drawing algorithm: faces are transparent negative space, offsets are normal to the path.
import type { DangoFrame, DangoState } from './dangoGrid.ts'

const round3 = (v: number): number => Number(v.toFixed(3))
const start = 'M8 33.6C8 25.65 11.20 20.35 16.25 17.08'
const leftOn = 'C18.7 15.50 20.1 14.60 21.65 12.53C23.5 10.05 25.02 8 28 8C32 8 33.20 11.10 36 13.10C38.10 14.60 40.15 16 44.50 16'
const leftOff = 'C18.48 15.99 22.5 16 28 16H44.50'
const right = 'H51.50C55.85 16 57.90 14.60 60 13.10C62.80 11.10 64 8 68 8C70.98 8 72.5 10.05 74.35 12.53C75.90 14.60 77.30 15.50 79.75 17.08'
const end = 'C84.80 20.35 88 25.65 88 33.6V53.2C88 65.65 82.24 72 70.85 72H25.15C13.76 72 8 65.65 8 53.2Z'

function rect(x: number, y: number, w: number, h: number, r: number): string {
  const n = round3, X = x + w, Y = y + h
  return `M${n(x+r)} ${y}H${n(X-r)}Q${X} ${y} ${X} ${n(y+r)}V${n(Y-r)}Q${X} ${Y} ${n(X-r)} ${Y}H${n(x+r)}Q${x} ${Y} ${x} ${n(Y-r)}V${n(y+r)}Q${x} ${y} ${n(x+r)} ${y}Z`
}
function happy(x: number): string {
  const a = (offset: number): number => round3(x+offset)
  return `M${a(-7.65)} 53.3C${a(-6.4)} 51.15 ${a(-3.8)} 48 ${x} 48C${a(3.8)} 48 ${a(6.4)} 51.15 ${a(7.65)} 53.3Q${a(8.35)} 54.85 ${a(6.8)} 55.6Q${a(5.25)} 56.35 ${a(4.15)} 54.85C${a(3.05)} 53.2 ${a(1.8)} 51.9 ${x} 51.9C${a(-1.8)} 51.9 ${a(-3.05)} 53.2 ${a(-4.15)} 54.85Q${a(-5.25)} 56.35 ${a(-6.8)} 55.6Q${a(-8.35)} 54.85 ${a(-7.65)} 53.3Z`
}
function cross(x: number): string {
  const pts = [[-8,-6],[-6,-8],[0,-2.45],[6,-8],[8,-6],[2.45,0],[8,6],[6,8],[0,2.45],[-6,8],[-8,6],[-2.45,0]]
  function near(a: number[], b: number[]): string {
    const dx=b[0]-a[0], dy=b[1]-a[1], k=1.05/Math.hypot(dx,dy)
    return round3(x+a[0]+dx*k)+' '+round3(52+a[1]+dy*k)
  }
  return pts.map((a,i)=>(i?'L':'M')+near(a,pts[(i+pts.length-1)%pts.length])+'Q'+round3(x+a[0])+' '+round3(52+a[1])+' '+near(a,pts[(i+1)%pts.length])).join('')+'Z'
}
export function rippleParts(state: DangoState, frame: DangoFrame = {}, joy=false): {body:string;face:string} {
  const body = start + (frame.earOn===false ? leftOff : leftOn) + right + end
  const dx = 4*Math.max(-1,Math.min(1,frame.eyeDx || 0))
  const eye = (x: number): string => {
    if(frame.closed || state==='bg') return rect(x-8,52,16,4,1.9)
    if(state==='done') return happy(x)
    if(state==='err') return cross(x)
    return rect(x-4,state==='wait' ? 40 : 44,8,16,3.35)
  }
  // The open assistant is smiling more widely than the hover face; it is not a seventh task state.
  const mouth = state==='err' ? '' : joy ? 'M42.5 60Q42.5 59.4 43.7 59.4H52.3Q53.5 59.4 53.5 60C53.5 63.6 50.9 66 48 66S42.5 63.6 42.5 60Z' : rect(44,60,8,4,1.7)
  return {body,face:eye(32+dx)+eye(64+dx)+mouth}
}
export function rippleMetrics(size: number) {
  const rings = size<32 ? 0 : size<64 ? 1 : 2
  const [x,y,w,h] = rings===2 ? [-18,-4,132,88] : rings===1 ? [-9,2,114,76] : [0,8,96,64]
  const near = 42*80/824 // 42 / 84 on the 824-unit icon tile; applied to the 80-unit Dango body
  return { width:size,height:Math.round(size*2/3),area:{x,y,width:w,height:h},viewBox:[x,y,w,h].join(' '),rings,
    near:round3(near),far:round3(2*near),line:round3(Math.max(8*80/824,Math.min(3,0.86*w/size))) }
}
