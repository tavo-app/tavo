// 把引擎模块拼成面板里能直接跑的一段内联脚本（面板 CSP 只允许内联脚本，没有 eval、没有外链）。
// 每个模块包进自己的函数作用域，`import {a} from './x.mjs'` 改写成从模块表取，彼此不会撞名。
// 约定（engineBundle 测试守着）：引擎文件只用单行具名 import 与 `export function` / `export const`。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
export const ENGINE_MODULES = ['catalog.mjs', 'profiles.mjs', 'engine/ease.mjs', 'engine/kind.mjs', 'engine/text.mjs', 'engine/mood.mjs', 'engine/music.mjs', 'engine/timeline.mjs', 'engine/markers.mjs', 'engine/overlays.mjs', 'engine/layout.mjs', 'engine/captions.mjs', 'engine/camera.mjs', 'engine/motion.mjs', 'engine/compose.mjs', 'engine/draw.mjs', 'engine/qc.mjs']
const key = (rel) => path.basename(rel, '.mjs')

export function transformModule(src, rel) {
  const names = []
  let body = src.replace(/^import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"];?\s*$/gm, (_, list, from) => {
    if (!from.startsWith('.')) throw Error(`${rel}: 引擎里不许 import 外部模块 ${from}`)
    return `const {${list.replace(/\s+as\s+/g, ': ')}} = __m[${JSON.stringify(key(from))}];`
  })
  if (/^\s*import\s/m.test(body)) throw Error(`${rel}: 只支持单行具名 import`)
  body = body.replace(/^export\s+(async\s+)?function\s+(\w+)/gm, (_, a, n) => { names.push(n); return `${a ?? ''}function ${n}` })
  body = body.replace(/^export\s+const\s+(\w+)/gm, (_, n) => { names.push(n); return `const ${n}` })
  if (/^export\s/m.test(body)) throw Error(`${rel}: 只支持 export function / export const`)
  return `__m[${JSON.stringify(key(rel))}] = (() => {\n${body}\nreturn { ${names.join(', ')} };\n})();\n`
}

export function buildEngineBundle(root = here) {
  const parts = ENGINE_MODULES.map((rel) => transformModule(fs.readFileSync(path.join(root, rel), 'utf8'), rel))
  return `(() => {\n'use strict';\nconst __m = {};\n${parts.join('\n')}\nconst VS = {};\nfor (const k of Object.keys(__m)) Object.assign(VS, __m[k]);\nVS.__modules = __m;\nglobalThis.VS = VS;\n})();\n`
}
