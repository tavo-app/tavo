// The popup is positioned in viewport coordinates. Use its untransformed edge, NOT its
// animated bounding box; the button may lie to the right of the final, width-capped panel.
export function roleWindowOrigin(
  p: {left:number; top?:number; bottom?:number},
  trigger: Pick<DOMRect, 'left'|'right'|'top'|'bottom'>,
  viewportHeight: number
): string {
  const x=Math.round((trigger.left+trigger.right)/2-p.left)
  const cy=(trigger.top+trigger.bottom)/2
  return p.bottom!==undefined
    ? `${x}px calc(100% + ${Math.round(cy-(viewportHeight-p.bottom))}px)`
    : `${x}px ${Math.round(cy-(p.top??0))}px`
}

type SurfaceTransition = {transitionProperty?:string; finished:Promise<unknown>}

// A CSS reversal may finish earlier than the nominal duration. Wait for the actual
// surface transitions, not a clock, child video, or unrelated animation. No-motion is synchronous.
export function afterRoleWindowExit(animations:readonly SurfaceTransition[], done:()=>void):()=>void {
  let current=true
  const moving=animations.filter(a=>a.transitionProperty==='transform'||a.transitionProperty==='opacity')
  if (!moving.length) done()
  else void Promise.allSettled(moving.map(a=>a.finished)).then(()=>{if(current)done()})
  return ()=>{current=false}
}
