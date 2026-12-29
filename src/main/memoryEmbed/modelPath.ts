// 随包向量模型目录在哪、齐不齐。**零 electron**（app 由调用方传进来），node --test 直接跑。
//
// 打包态：package.json 的 extraResources 把仓库 `resources/embed-model` 整个放到 `<Resources>/embed-model`；
// 开发态：直接读仓库里的 `resources/embed-model`（`npm run embed:fetch` 备齐，CI 精简克隆里没有）。
// 缺任何一个文件 → null：调用方据此把 embedder 置成 'absent'，召回退回关键词，不报错、不提示。
import fs from 'node:fs'
import path from 'node:path'

export const EMBED_RESOURCE_DIR = 'embed-model'

export type EmbedManifest = {
  model: { repo: string; revision: string; dir: string; dims: number; files: { path: string; size: number; sha256: string }[] }
  wasm: { package: string; version: string; dir: string; files: { name: string; from: string; size: number; sha256: string }[] }
}

export function readEmbedManifest(dir: string): EmbedManifest | null {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as EmbedManifest
    if (!m?.model?.dir || !Array.isArray(m.model.files) || !m.model.files.length) return null
    if (!m?.wasm?.dir || !Array.isArray(m.wasm.files) || !m.wasm.files.length) return null
    return m
  } catch {
    return null
  }
}

/** 目录里 manifest 列的文件都在、大小都对才算齐。**只比大小不算哈希** —— 启动时把 135MB 过一遍 SHA256 不值；
 *  哈希在构建时由 scripts/fetch-embed-model.mjs 校过。 */
export function embedModelComplete(dir: string): boolean {
  const m = readEmbedManifest(dir)
  if (!m) return false
  const want = [
    ...m.model.files.map((f) => ({ p: path.join(dir, m.model.dir, f.path), size: f.size })),
    ...m.wasm.files.map((f) => ({ p: path.join(dir, m.wasm.dir, f.name), size: f.size }))
  ]
  return want.every(({ p, size }) => {
    try {
      const st = fs.statSync(p)
      return st.isFile() && st.size === size
    } catch {
      return false
    }
  })
}

export type EmbedAppLike = { isPackaged: boolean; getAppPath(): string }

/** 随包模型目录；**拿不到或缺文件就返回 null，绝不抛**。 */
export function modelDirFor(app: EmbedAppLike, resourcesPath: string | undefined = process.resourcesPath): string | null {
  let dir: string
  if (app.isPackaged) {
    if (!resourcesPath) return null
    dir = path.join(resourcesPath, EMBED_RESOURCE_DIR)
  } else {
    const appPath = app.getAppPath()
    if (!appPath) return null
    dir = path.join(appPath, 'resources', EMBED_RESOURCE_DIR)
  }
  return embedModelComplete(dir) ? dir : null
}
