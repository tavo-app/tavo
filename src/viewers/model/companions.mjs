// 伴随资源（gltf 的 .bin 与贴图、obj 的 .mtl 与贴图、fbx 的外部贴图）的地址（文件预览适配器 Task 5）。不引 three，node 里直接测。
// 路径归一只有 shared/filePreview.ts 的 normalizeCompanionRel 一份（裁定 P6）：反斜杠当分隔符、绝对路径退回主文件同目录同名文件、
// 越界写法一律不要。主进程 easview 的 f 路由再按同一个函数判一遍（越界 → 404），这里只是让读取器别去取明知取不到的地址。
import { normalizeCompanionRel } from '../../shared/filePreview.ts'

/** fileUrl（easview://v/f/<会话号>/<文件名>）所在的「目录」，以 / 结尾。读取器的相对地址都基于它。 */
export function dirUrl(fileUrl) {
  return fileUrl.slice(0, fileUrl.lastIndexOf('/') + 1)
}

/** 文件里写的相对路径 → 会话里的地址；越界 / 扩展名不在白名单 → null。 */
export function companionUrl(base, rel) {
  const n = normalizeCompanionRel(rel)
  return n.ok ? base + n.segs.map(encodeURIComponent).join('/') : null
}

const FBX_BINARY_MAGIC = 'Kaydara FBX Binary  \u0000'
const NAME_KEYS = ['RelativeFilename', 'Filename', 'FileName']
const MAX_NAME = 4096

const latin1 = (bytes, from, to) => {
  let s = ''
  for (let i = from; i < to; i++) s += String.fromCharCode(bytes[i])
  return s
}
const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0))
/** 字节串里找 needle（不拼大字符串：二进制 FBX 可能有 200MB），回所有起点。 */
function findAll(bytes, needle) {
  const hits = []
  for (let at = bytes.indexOf(needle[0]); at >= 0 && at + needle.length <= bytes.length; at = bytes.indexOf(needle[0], at + 1)) {
    let k = 1
    while (k < needle.length && bytes[at + k] === needle[k]) k++
    if (k === needle.length) hits.push(at)
  }
  return hits
}

/**
 * FBX 里写的贴图文件名（Video / Texture 节点的 Filename / FileName / RelativeFilename），按出现顺序。
 * ASCII：`RelativeFilename: "textures\wood.png"`（导出工具不转义反斜杠）。二进制：节点记录里名字后面跟一个
 * 'S' 类型属性（uint32 小端长度 + 字节）。读不懂的地方跳过、从不抛——这只是给 URL 改写用的线索。
 */
export function fbxTextureNames(bytes) {
  const out = []
  if (!(bytes instanceof Uint8Array) || bytes.length < 8) return out
  if (latin1(bytes, 0, Math.min(bytes.length, 21)) === FBX_BINARY_MAGIC) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    for (const key of NAME_KEYS) {
      // 节点名前面是 1 字节的名字长度；名字后面紧跟属性类型 'S'
      const needle = ascii(String.fromCharCode(key.length) + key + 'S')
      for (const at of findAll(bytes, needle)) {
        const lenAt = at + needle.length
        if (lenAt + 4 > bytes.length) continue
        const len = view.getUint32(lenAt, true)
        if (len === 0 || len > MAX_NAME || lenAt + 4 + len > bytes.length) continue
        out.push({ at, name: new TextDecoder().decode(bytes.subarray(lenAt + 4, lenAt + 4 + len)) })
      }
    }
    return out.sort((a, b) => a.at - b.at).map((x) => x.name)
  }
  const text = new TextDecoder().decode(bytes)
  for (const m of text.matchAll(/^[ \t]*(?:RelativeFilename|Filename|FileName):[ \t]*"([^"\r\n]{1,4096})"/gm)) out.push(m[1])
  return out
}

/**
 * FBXLoader 对外部贴图只取 `name.split('\\').pop()`——`textures\wood.png` 会去主文件同目录找 `wood.png`，子目录丢了。
 * 这里把文件里写的**相对**路径（归一后不止一段）按 basename 记下来：basename → `textures/wood.png`。
 * 绝对路径不记（读取器本来就退回同目录同名文件，正是 Review Focus 第 2 条要的）；越界 / 扩展名不对的不记；同名取第一个。
 */
export function fbxBasenameRemap(names) {
  const map = new Map()
  for (const name of names) {
    if (/^([A-Za-z]:)?[\\/]/.test(name)) continue
    const n = normalizeCompanionRel(name)
    if (!n.ok || n.segs.length < 2) continue
    const base = n.segs[n.segs.length - 1]
    if (!map.has(base)) map.set(base, n.segs.join('/'))
  }
  return map
}

/** LoadingManager 的 URL 改写：只改「基目录 + 一个 basename」且 basename 在映射表里的；其余原样。 */
export function remapFbxUrl(url, base, remap) {
  if (typeof url !== 'string' || !url.startsWith(base)) return url
  const rest = url.slice(base.length)
  if (!rest || rest.includes('/')) return url
  const hit = remap.get(rest)
  return hit ? base + hit.split('/').map(encodeURIComponent).join('/') : url
}

/** OBJ 的材质库（第一行 `mtllib <名字>`，名字是这一行剩下的全部、去掉首尾空白）；没有 → null。 */
export function mtllibOf(text) {
  const m = /^[ \t]*mtllib[ \t]+(.+?)[ \t]*\r?$/m.exec(text)
  return m ? m[1] : null
}
