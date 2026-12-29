// Early dev-only home bootstrap. Import graph must not load profile/account/key modules.
import {verifyOwnedExecutable} from '../agentChat/omp/verifyOwnedExecutable.ts'
interface AppPaths {
 isPackaged:boolean
 getAppPath():string
 getPath(name:'home'|'userData'):string
 setPath(name:'home',value:string):void
}
export function applyOwnedVerificationHome(app:AppPaths,env:NodeJS.ProcessEnv,setApplicationHome:(home:string)=>void):boolean {
 // A packaged build never runs owned verification, no matter what the environment claims.
 // Without this, a stray inherited EAS_VERIFY_OWNED_ROOT/EAS_VERIFY_OMP_EXECUTABLE would make
 // a released app fail verifyOwnedExecutable and app.exit(78) before it ever starts — fail-closed,
 // but a real released-app regression, not merely a dev/test concern.
 if(app.isPackaged)return false
 if(!env.EAS_VERIFY_OWNED_ROOT&&!env.EAS_VERIFY_OMP_EXECUTABLE)return false
 // This is a candidate home, not a relaxation of the later actual-native-home check.
 const candidate={isPackaged:app.isPackaged,appPath:app.getAppPath(),resourcesPath:'',userData:app.getPath('userData'),home:env.HOME??''}
 verifyOwnedExecutable(candidate,env)
 app.setPath('home',candidate.home)
 setApplicationHome(candidate.home)
 return true
}
