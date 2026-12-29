// Explicit packaged developer channel. No effect on the release, existing Island Lab or an ordinary dev process.
import fs from 'node:fs'
import path from 'node:path'
import {labEnvironment} from './islandLabPolicy.ts'
export const ROLE_PREVIEW_NAME='Eas-Term Role Preview'
export function rolePreviewIdentity(name:string,packaged:boolean):boolean {return packaged&&name===ROLE_PREVIEW_NAME}
interface PreviewStart {
 name:string;packaged:boolean;appData:string;temporary:string;argv:readonly string[];env:NodeJS.ProcessEnv
 setPath:(key:'home'|'userData'|'sessionData',dir:string)=>void;setHome:(dir:string)=>void
}
function childDir(parent:string,leaf:string):string {
 const dir=path.join(parent,leaf)
 try{fs.mkdirSync(dir,{mode:0o700})}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e}
 if(!fs.lstatSync(dir).isDirectory()||fs.realpathSync(dir)!==dir)throw Error('Role Preview: unsafe profile directory')
 return dir
}
export function bootstrapRolePreview(o:PreviewStart):boolean {
 if(!rolePreviewIdentity(o.name,o.packaged))return false
 // Never accept a caller-supplied path. Automated packaged smoke uses a unique disposable profile, not the user's preview.
 const smoke=o.env.EAS_SMOKE==='1'&&o.argv.some(x=>/^--remote-debugging-port=\d+$/.test(x))
 const dataRoot=smoke?fs.mkdtempSync(path.join(fs.realpathSync(o.temporary),'eas-role-preview-smoke-')):fs.realpathSync(o.appData)
 const profile=childDir(dataRoot,ROLE_PREVIEW_NAME)
 const home=childDir(profile,'isolated-home'),sessions=childDir(profile,'sessions')
 for(const name of ['.eas','.codex','.claude','.dsh','.omp','.config','.cache','.local'])childDir(home,name)
 for(const name of ['state','share'])childDir(path.join(home,'.local'),name)
 childDir(profile,'agent-history')
 const clean=labEnvironment(o.env,home)
 for(const k of Object.keys(clean))if((k.startsWith('EAS_')&&!['EAS_SMOKE','EAS_VERIFY','EAS_QUIET'].includes(k))||/TOKEN|SECRET|PASSWORD|API[_-]?KEY|AUTHORIZATION/i.test(k))delete clean[k]
 Object.assign(clean,{HOME:home,USERPROFILE:home,SSH_AUTH_SOCK:'',GIT_CONFIG_GLOBAL:path.join(home,'.gitconfig')})
 for(const k of Object.keys(o.env))if(!(k in clean))delete o.env[k]
 Object.assign(o.env,clean);o.setPath('home',home);o.setPath('userData',profile);o.setPath('sessionData',sessions);o.setHome(home)
 return true
}
