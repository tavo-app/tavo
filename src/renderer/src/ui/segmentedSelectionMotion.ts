export interface SegmentBox { x: number; y: number; width: number; height: number }
const valid = (r: SegmentBox): boolean => Object.values(r).every(Number.isFinite) && r.width > 0 && r.height > 0
const near = (a: SegmentBox, b: SegmentBox): boolean => (['x','y','width','height'] as const).every(k => Math.abs(a[k]-b[k]) < .05)
export function segmentCurrentFrame(live: SegmentBox, beforeRoot: SegmentBox, afterRoot: SegmentBox): SegmentBox {
  return { ...live, x: live.x-afterRoot.x+beforeRoot.x, y: live.y-afterRoot.y+beforeRoot.y }
}
export function segmentMode(a: SegmentBox, b: SegmentBox, known: boolean, reduced: boolean): 'snap'|'fade'|'move' {
  if (!known || !valid(a) || !valid(b) || near(a,b)) return 'snap'
  return reduced || Math.abs(a.y+a.height/2-b.y-b.height/2) > Math.max(a.height,b.height)/2 ? 'fade' : 'move'
}

/** Local to a committed opt-in group. Importing this module never reads the DOM. */
export function createSegmentedSelection(root: HTMLElement, plate: HTMLElement): { sync(): void; dispose(): void } {
  const win=root.ownerDocument.defaultView!
  const reduce=win.matchMedia('(prefers-reduced-motion: reduce)')
  let dead=false, selected: HTMLButtonElement|null=null, signature='', generation=0
  let pending: { value: string; root: SegmentBox; keyboard: boolean; opacity: number }|null=null
  let flights: Animation[]=[]
  const iconColors=new WeakMap<Element,string>(), watched=new Set<Element>()
  const buttons=():HTMLButtonElement[]=>Array.from(root.querySelectorAll(':scope > button'))
  const view=(el:Element):SegmentBox=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}}
  const local=(box:SegmentBox):SegmentBox=>{
    const r=view(root),cs=win.getComputedStyle(root),sx=r.width/(parseFloat(cs.width)||r.width||1),sy=r.height/(parseFloat(cs.height)||r.height||1)
    return {x:(box.x-r.x)/sx,y:(box.y-r.y)/sy,width:box.width/sx,height:box.height/sy}
  }
  const shape=():string=>JSON.stringify([buttons().map(b=>({box:local(view(b)),value:b.dataset.value,disabled:b.disabled,text:b.textContent})),root.getAttribute('aria-label'),
    ...['--sel-bg','--sel-fg','--t-2'].map(k=>win.getComputedStyle(root).getPropertyValue(k))])
  const cancel=():void=>{generation++;for(const a of flights)a.cancel();flights=[];root.removeAttribute('data-seg-moving')}
  const at=(b:SegmentBox):void=>{
    // Static layout painting matches the original button's fractional-pixel edges.
    // These absolute coordinates change once; only transform is animated below.
    plate.style.left=b.x+'px';plate.style.top=b.y+'px'
    plate.style.width=b.width+'px';plate.style.height=b.height+'px'
    plate.style.transform='none'
    plate.style.opacity='1'
  }
  const sync=(force=false):void=>{
    if(dead)return
    const rows=buttons(),next=rows.find(b=>b.getAttribute('aria-pressed')==='true')??null
    for(const b of rows)if(!watched.has(b)){size.observe(b);watched.add(b)}
    for(const b of watched)if(b!==root&&!rows.includes(b as HTMLButtonElement)){size.unobserve(b);watched.delete(b)}
    const changed=shape(),ready=root.hasAttribute('data-seg-ready')
    if(!force&&!pending&&next===selected&&signature===changed)return
    const action=pending;pending=null
    const from=ready?local(action?segmentCurrentFrame(view(plate),action.root,view(root)):view(plate)):null
    const known=!!action&&action.value===next?.dataset.value&&!!selected&&selected!==next&&ready&&!force
    cancel()
    selected=next;signature=changed
    if(!next||next.disabled||!root.getClientRects().length||view(root).width<=0||view(root).height<=0){
      // Removing the plate must not start the legacy button's background fade.
      const prior=next?.style.getPropertyValue('transition'),priority=next?.style.getPropertyPriority('transition')
      if(next)next.style.setProperty('transition','none','important')
      root.removeAttribute('data-seg-ready')
      if(next){view(next);if(prior)next.style.setProperty('transition',prior,priority);else next.style.removeProperty('transition')}
      return
    }
    const to=local(view(next)),mode=from?segmentMode(from,to,known,reduce.matches):'snap'
    // Capture unselected SVG's own semantic colour, not an animated/current selected colour.
    for(const b of rows)for(const svg of b.querySelectorAll('svg'))if(b!==next)iconColors.set(svg,win.getComputedStyle(svg).color)
    at(to);root.setAttribute('data-seg-ready','')
    if(mode==='snap')return
    const token=win.getComputedStyle(root),fg=token.getPropertyValue('--sel-fg').trim(),normal=token.getPropertyValue('--t-2').trim()
    const frames=mode==='move'?segmentFrames(from!,to):[to,to]
    const radius=parseFloat(token.getPropertyValue('--radius-xs'))||0
    const duration=segmentDuration(action!.keyboard,mode==='fade')
    root.setAttribute('data-seg-moving','')
    const opts={duration,easing:'ease-in-out',fill:'none' as FillMode}
    const keyframes:Keyframe[]=mode==='move'?frames.map((r,i)=>({
      offset:i/64,transform:'translate('+(r.x-to.x)+'px,'+(r.y-to.y)+'px) scale('+r.width/to.width+','+r.height/to.height+')',
      borderRadius:(radius/(r.width/to.width))+'px / '+(radius/(r.height/to.height))+'px'
    })):[{opacity:action!.opacity<1?action!.opacity:0},{opacity:1}]
    const anim=plate.animate(keyframes,{...opts,id:'segmented-selection'});flights.push(anim)
    if(mode==='move'){
      for(const b of rows){
        const ink=[...b.querySelectorAll<HTMLElement>(':scope > .ui-seg-label, :scope > svg')]
        for(const el of ink){
          const r=local(view(el)),cx=r.x+r.width/2,cy=r.y+r.height/2
          const plain=el.tagName.toLowerCase()==='svg'?(iconColors.get(el)??normal):normal
          const colors=frames.map((p,i)=>({offset:i/64,color:cx>=p.x&&cx<=p.x+p.width&&cy>=p.y&&cy<=p.y+p.height?fg:plain,easing:'steps(1,end)'}))
          flights.push(el.animate(colors,{...opts,id:'segmented-ink'}))
        }
      }
    }
    const own=generation
    void anim.finished.then(()=>{if(!dead&&generation===own){cancel();at(local(view(next)));signature=shape()}},()=>{})
  }
  const snap=():void=>{pending=null;sync(true)}
  const capture=(event:Event):void=>{
    const target=event.target instanceof Element?event.target.closest<HTMLButtonElement>('button'):null
    if(!target||target.parentElement!==root||target.disabled||target===selected)return
    pending={value:target.dataset.value??'',root:view(root),
      keyboard:(event as MouseEvent).detail===0,opacity:Number(win.getComputedStyle(plate).opacity)}
  }
  const size=new ResizeObserver(()=>{if(!dead&&shape()!==signature)snap()})
  size.observe(root);watched.add(root)
  const theme=new MutationObserver(snap);theme.observe(root.ownerDocument.documentElement,{attributes:true,attributeFilter:['data-theme','style','lang','class']})
  const scroll=(e:Event):void=>{if(e.target instanceof Node&&e.target.contains(root))snap()}
  root.addEventListener('click',capture,true)
  win.addEventListener('resize',snap);win.addEventListener('scroll',scroll,true);reduce.addEventListener('change',snap)
  return {sync:()=>sync(),dispose:()=>{
    if(dead)return;dead=true;pending=null;cancel();size.disconnect();theme.disconnect();watched.clear()
    root.removeEventListener('click',capture,true);win.removeEventListener('resize',snap);win.removeEventListener('scroll',scroll,true);reduce.removeEventListener('change',snap)
    root.removeAttribute('data-seg-ready');plate.style.cssText=''
  }}
}

export function segmentDuration(keyboard: boolean, reduced: boolean): number { return reduced ? 150 : keyboard ? 170 : 280 }
export function segmentFrames(a: SegmentBox, b: SegmentBox): SegmentBox[] {
  const right = b.x+b.width/2 >= a.x+a.width/2
  const mix = (x: number,y: number,t: number): number => x+(y-x)*t
  const middle = (front: number,back: number,progress: number,h: number): SegmentBox => {
    const x=mix(a.x,b.x,right?back:front), edge=mix(a.x+a.width,b.x+b.width,right?front:back)
    const height=mix(a.height,b.height,progress)*h
    return {x,y:mix(a.y+a.height/2,b.y+b.height/2,progress)-height/2,width:Math.max(.1,edge-x),height}
  }
  const points=[a,middle(.86,.12,.375,.85),middle(.99,.86,.75,.95),b], stops=[0,.375,.75,1]
  return Array.from({length:65},(_,i)=>{
    if(!i)return {...a}; if(i===64)return {...b}
    const t=i/64, j=t<stops[1]?0:t<stops[2]?1:2, k=(t-stops[j])/(stops[j+1]-stops[j])
    const p=points[j],q=points[j+1]
    return {x:mix(p.x,q.x,k),y:mix(p.y,q.y,k),width:mix(p.width,q.width,k),height:mix(p.height,q.height,k)}
  })
}
