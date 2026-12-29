import {redactSecrets} from '../assistant/gate.ts'
import {stripVTControlCharacters} from 'node:util'
export function evidenceText(input:string){
 return redactSecrets(stripVTControlCharacters(input).replace(/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ')).replaceAll('[已遮]','[•••]').trim() // i18n-allow: 统一日志脱敏占位
}
import type {ManualTestResult,TapCounts} from '../../shared/manualCloudTests.ts'

/** Recognize the Node TAP reporter's complete, top-level trailer, not arbitrary
 * lines in a test's diagnostics. On ambiguity the UI shows only the exit code. */
export function tapSummary(r:ManualTestResult):TapCounts|undefined {
 if(!['passed','test-failed'].includes(r.state)||r.truncated!==false||!r.tail||r.tail.length>16384)return
 const text=r.tail.replace(/\r\n/g,'\n').trimEnd()
 if(!text.startsWith('TAP version 13\n'))return
 const m=/^1\.\.(\d+)\n# tests (\d+)\n# suites (\d+)\n# pass (\d+)\n# fail (\d+)\n# cancelled (\d+)\n# skipped (\d+)\n# todo (\d+)\n# duration_ms \d+(?:\.\d+)?$/m.exec(text)
 if(!m||m.index+m[0].length!==text.length||/^1\.\.\d+/m.test(text.slice(0,m.index)))return
 const [plan,total,suites,passed,failed,cancelled,skipped,todo]=m.slice(1).map(Number)
 if(![plan,total,suites,passed,failed,cancelled,skipped,todo].every(Number.isSafeInteger)||plan>total+suites||total!==passed+failed+cancelled+skipped+todo)return
 if((r.state==='passed')!==(r.exitCode===0)||((failed+cancelled)>0)===(r.state==='passed'))return
 let top=0,inDiagnostic=false,firstFailure:string|undefined
 for(const line of text.slice(0,m.index).split('\n')){
  if(/^ +---$/.test(line)){inDiagnostic=true;continue}
  if(inDiagnostic){if(/^ +\.\.\.$/.test(line))inDiagnostic=false;continue}
  const point=/^((?: {4})*)(not ok|ok) (\d+)(?: - (.*))?$/.exec(line)
  if(!point)continue
  if(!point[1]&&Number(point[3])!==++top)return
  if(failed&&!firstFailure&&point[2]==='not ok'&&point[4]&&!/\s#\s*(?:SKIP|TODO)\b/i.test(point[4]))firstFailure=evidenceText(point[4]).slice(0,200)
 }
 if(top!==plan||inDiagnostic)return
 return {total,passed,failed,skipped,todo,cancelled,...(firstFailure?{firstFailure}:{})}
}
