import {parentPort, workerData} from 'node:worker_threads'
import {setCurrentLang} from '../../shared/i18n/current.ts'
import {analyzeProject} from './codeGraphAnalyze.ts'

const root = typeof workerData?.root === 'string' ? workerData.root : ''
if (workerData?.lang === 'en' || workerData?.lang === 'zh') setCurrentLang(workerData.lang)
analyzeProject(root).then(
  (graph) => parentPort?.postMessage({ok: true, graph}),
  (e) => parentPort?.postMessage({ok: false, error: e instanceof Error ? e.message : String(e)})
)
