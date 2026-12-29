// 读取器 / 渲染器抛出来的东西 → PreviewErrorCode（src/shared/filePreview.ts）。句子在宿主渲染层词典里，这里只给码。
// 认得出的几类：HTTP 状态（FileLoader 的 HttpError 带 response）、版本太旧、WebGL 起不来、读坏了；其余 unknown。

/** 各种形状的「错误」里取一句话：Error、DRACOLoader worker 回的 { type: 'error', error }、字符串。 */
function messageOf(err) {
  if (typeof err === 'string') return err
  if (err && typeof err === 'object') {
    if (typeof err.message === 'string' && err.message) return err.message
    if (typeof err.error === 'string') return err.error
  }
  return ''
}

/** @returns {'missing' | 'too-large' | 'unsupported-version' | 'webgl' | 'parse' | 'companion-missing' | 'unknown'} */
export function classifyModelError(err) {
  const status = err && typeof err === 'object' && err.response && typeof err.response === 'object' ? err.response.status : undefined
  if (status === 404 || status === 410) return 'missing'
  if (status === 413) return 'too-large'
  if (typeof status === 'number') return 'unknown'

  const msg = messageOf(err)
  // gltf 引的外部 .bin 取不到（没拷过来 / 在目录外 → f 路由 404）：GLTFLoader 把它包成这句再抛。不是「文件可能已损坏」（Task 5 评审 Minor 4）
  if (/^THREE\.GLTFLoader: Failed to load buffer /.test(msg)) return 'companion-missing'
  // FBX 7.0 以前（ASCII 头里的 FBXVersion / 二进制头里的版本号）、glTF 1.0 / 旧版 glb
  if (/FBX version not supported|glTF versions >= ?2\.0|Legacy binary file|Unsupported asset/i.test(msg)) return 'unsupported-version'
  if (/WebGL/.test(msg)) return 'webgl'
  if (err instanceof SyntaxError || err instanceof RangeError) return 'parse'
  // three 的读取器 / 解码器自己抛的都是「这份文件读不下去」：THREE.FBXLoader: … / THREE.DRACOLoader: Decoding failed … / meshopt
  if (/^THREE\.\w+:/.test(msg) || /^Malformed buffer data/.test(msg)) return 'parse'
  // 读取器在坏数据上跑出来的 TypeError（读到 undefined 的属性）；网络层取不到（Failed to fetch）不算
  if (err instanceof TypeError && msg && !/fetch|network/i.test(msg)) return 'parse'
  return 'unknown'
}
