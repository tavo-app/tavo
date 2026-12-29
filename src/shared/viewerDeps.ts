// 按需下载的查看器包（文件预览适配器）：3D（three.js + 读取器 + Draco 解码器）与 PDF（pdf.js + worker + cmaps / 字体 / wasm）。
// 主进程与渲染层、构建脚本与发布脚本共用。查看器不进主包：用户第一次看 3D / PDF 时点下载，从自家服务器拉到 userData/deps/，
// SHA256 逐字节校验后缓存（eas.biily.top/deps/ 是已登记的出站，不用公共 CDN）。
//
// 包由 scripts/build-viewer-deps.mjs 从钉死版本的 devDependency（three / pdfjs-dist）+ src/viewers/** 可复现地构建；
// 包内容不含版本号，所以只升构建号时 SHA 不变。**改了 src/viewers/**（含 shared/bridge.mjs，两个包都带它；3D 页还引 shared/filePreview.ts
// 的 normalizeCompanionRel，改它 3D 包也变）、升 three / pdfjs-dist / esbuild（package.json 精确版本，换 esbuild 两个包的 viewer.js 都可能变），
// 或改了 resources/licenses/Apache-2.0.txt（3D 包的 licenses/draco.txt 由它拼成）：**
//   1. node scripts/build-viewer-deps.mjs --check —— 列出内容变了的包和建议的新值；
//   2. 下面对应那行的 version（上游版本没变就构建号 +1，变了就 `<新上游版本>-1`）、sha256、size 一起改（file / url 随 version 自动变）；
//   3. 发版前 bash scripts/publish-deps.sh 把新包传上去（对外动作，先问用户），否则用户点下载 404。
// 单测 scripts/lib/viewerPack.test.mjs 每次 npm test 都重建一遍并与这里比对，漏了第 2 步会红。

export type ViewerBundleId = 'model' | 'pdf'

export interface ViewerBundle {
  readonly id: ViewerBundleId
  /** `<上游版本>-<我们的构建号>`。 */
  readonly version: string
  /** 服务器与 userData/deps/ 里的文件名：`viewer-<id>-<version>.pack`。 */
  readonly file: string
  readonly url: string
  readonly sha256: string
  /** 字节数：下载进度分母、下载闸里「约 N MB」。 */
  readonly size: number
}

export const VIEWER_DEPS_ORIGIN = 'https://eas.biily.top/deps/'

function bundle(id: ViewerBundleId, version: string, sha256: string, size: number): ViewerBundle {
  const file = `viewer-${id}-${version}.pack`
  return Object.freeze({ id, version, file, url: VIEWER_DEPS_ORIGIN + file, sha256, size })
}

export const VIEWER_BUNDLES: Readonly<Record<ViewerBundleId, ViewerBundle>> = Object.freeze({
  model: bundle('model', '0.187.0-6', '26e4b7ffe8b0ff99976641b9c5f59a420d82436223d7c09fd8984378e78fe20f', 1043138),
  pdf: bundle('pdf', '6.5.438-7', '25a7d2efc518054b0e2b38a826eea8d6f425d9903e1fa058354a5ab05f0ed53f', 5119916),
})

export const isViewerBundleId = (x: unknown): x is ViewerBundleId => x === 'model' || x === 'pdf'

// ---- 下载（Task 3）：主进程 src/main/web/viewerDepsCore.ts 只回错误码，句子在渲染层词典 viewer.preview.dl.<code> ----

/** http = 服务器回了非 2xx（带 status）· network = 连不上 / 半路断 · timeout = 30 秒没有新字节 ·
 *  checksum = 字节数或 SHA256 对不上（已丢弃）· cancelled = 用户点了取消 · disk = 建目录 / 写 / 改名失败。 */
export type ViewerDownloadError = 'http' | 'network' | 'timeout' | 'checksum' | 'cancelled' | 'disk'
export type ViewerDownloadResult = { ok: true } | { ok: false; code: ViewerDownloadError; status?: number }
/** 推给发起下载的窗口（`viewer:downloadProgress`，≤ 10 次/秒）；total 是钉死的 size，不信服务器的 content-length。 */
export type ViewerProgress = {
  id: ViewerBundleId
  phase: 'downloading' | 'done' | 'error'
  received: number
  total: number
  code?: ViewerDownloadError
  status?: number
}
/** userData/deps/ 里我们自己以前下过、现在不再用的文件（精确文件名，连同 `.part`）。只给 cleanupLegacy 用（计划层取法 12）。 */
export const LEGACY_DEP_FILES: readonly string[] = Object.freeze(['model-viewer-umd.min.js'])
