import fs from 'node:fs'

// A diagnostic aid, not an install/signature policy. Never change the updater's
// verification result or accept a previously observed path after a failed recheck.
function observed(bin:string):string|undefined{
  try{
    if(fs.realpathSync(bin)!==bin)return
    const s=fs.lstatSync(bin,{bigint:true})
    if(s.isFile())return [s.dev,s.ino,s.size,s.ctimeNs,s.mtimeNs].join(':')
  }catch{/* Normal CLI startup is independent of preflight support. */}
}
export function withBootEntryPin(bin:string,verify:()=>void,pins?:Map<string,string>):void{
  if(!pins){verify();return}
  pins.delete(bin)
  const before=observed(bin)
  verify()
  if(before&&before===observed(bin))pins.set(bin,before)
}
