// Runs before any configuration side-effect import; no environment request = no behavior change.
import {app} from 'electron'
import {applyOwnedVerificationHome} from './verifyOwnedBootstrap.ts'
import {setApplicationHome} from '../appHome.ts'
delete process.env.EAS_VERIFY_OWNED_READY
try { if(applyOwnedVerificationHome(app,process.env,setApplicationHome))process.env.EAS_VERIFY_OWNED_READY='1' }
catch {
 console.error('[owned verification] invalid isolated bootstrap; exiting before configuration')
 app.exit(78)
 // Native exit is synchronous. This additionally prevents import evaluation if a host
 // implementation ever returns unexpectedly, rather than continuing into real config.
 throw new Error('owned verification bootstrap did not terminate')
}
