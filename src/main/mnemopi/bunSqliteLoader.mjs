import fs from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const COMPAT_URL = new URL('./nodeSqliteCompat.mjs', import.meta.url).href
const BUN_MODULE_URL = new URL('./bunModuleCompat.mjs', import.meta.url).href
const BUN_FFI_URL = new URL('./bunFfiCompat.mjs', import.meta.url).href

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'bun') return { url: BUN_MODULE_URL, shortCircuit: true }
  if (specifier === 'bun:ffi') return { url: BUN_FFI_URL, shortCircuit: true }
  if (specifier === 'bun:sqlite') return { url: COMPAT_URL, shortCircuit: true }
  try {
    return await nextResolve(specifier, context)
  } catch (error) {
    // 包内源码使用无扩展名的相对 TypeScript import；Node 的 ESM 默认不补 .ts。
    if (context.parentURL?.includes('/node_modules/@oh-my-pi/') && specifier.startsWith('.') && !specifier.endsWith('.ts')) {
      const tsSpecifier = specifier.endsWith('.js') ? specifier.slice(0, -3) + '.ts' : specifier + '.ts'
      try { return await nextResolve(tsSpecifier, context) }
      catch { return nextResolve(specifier + '/index.ts', context) }
    }
    throw error
  }
}

export async function load(url, context, nextLoad) {
  if (url === 'bun:ffi') return nextLoad(BUN_FFI_URL, context)
  if (url.includes('/node_modules/@oh-my-pi/') && url.endsWith('.json')) {
    const data = JSON.parse(await fs.readFile(fileURLToPath(url), 'utf8'))
    const named = data && typeof data === 'object' && !Array.isArray(data)
      ? Object.keys(data).filter((key) => key !== 'default' && /^[$A-Z_a-z][$\w]*$/.test(key)).map((key) => `export const ${key} = ${JSON.stringify(data[key])};`).join('\n')
      : ''
    return { format: 'module', source: `${named}\nexport default ${JSON.stringify(data)}`, shortCircuit: true }
  }
  if (url.includes('/node_modules/@oh-my-pi/') && /\.(?:html|md|txt)$/.test(url)) {
    const source = await fs.readFile(fileURLToPath(url), 'utf8')
    return { format: 'module', source: `export default ${JSON.stringify(source)}`, shortCircuit: true }
  }
  if (url === 'bun:sqlite') return nextLoad(COMPAT_URL, context)
  if (url === 'bun') return nextLoad(BUN_MODULE_URL, context)
  if (url.includes('/node_modules/@oh-my-pi/') && url.endsWith('.js')) {
    const source = await fs.readFile(fileURLToPath(url), 'utf8')
    if (source.includes('import.meta.dir')) return { format: 'module', source: source.replaceAll('import.meta.dir', 'import.meta.dirname'), shortCircuit: true }
  }
  if (url.includes('/node_modules/@oh-my-pi/') && url.endsWith('.ts')) {
    const source = (await fs.readFile(fileURLToPath(url), 'utf8')).replaceAll('import.meta.dir', 'import.meta.dirname')
    const out = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, useDefineForClassFields: true }
    })
    return { format: 'module', source: out.outputText, shortCircuit: true }
  }
  return nextLoad(url, context)
}
