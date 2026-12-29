// 3D 查看器的读取器（文件预览适配器 Task 5）：glb / gltf / fbx / obj / stl，一个 LoadingManager 管全部请求。
// TRANSPORT=fetch（Task 0）：读取器直接取 cfg.fileUrl，伴随资源按 fileUrl 的「目录」取相对地址，主进程 easview 的 f 路由把关
// （越界 / 不在白名单 / 不是 gltf·obj·fbx 会话 → 404）。取不到的贴图不算错：数进 missing、把坏贴图从材质上摘掉，模型照常显示。
// 解码器只从包里取（libBase + 'draco/'、meshopt 内嵌在 viewer.js），不联网；KTX2 / Basis 贴图本期不支持（spec 第六节 14）。
// 动画一律不播（不建 mixer）。
import { LoadingManager, FileLoader, Group, Mesh, MeshStandardMaterial } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { dirUrl, companionUrl, fbxTextureNames, fbxBasenameRemap, remapFbxUrl, mtllibOf } from './companions.mjs'

/** 贴图都到齐（或失败）最多等这么久；超时照样往下走（宿主另有 120 秒就绪超时，计划层取法 21）。 */
const SETTLE_TIMEOUT_MS = 30000

/** 默认材质：中灰、不金属（计划层取法 8）。STL、没有材质库的 OBJ 用它。 */
export function neutralMaterial(extra = {}) {
  return new MeshStandardMaterial({ color: 0x9a9a9a, roughness: 0.6, metalness: 0, ...extra })
}

/** 材质上的贴图槽里，读失败的那些（TextureLoader 先给空 Texture、失败后 image 一直是空；TGA 是 DataTexture，data 是空）。 */
const brokenTexture = (v) => Boolean(v && v.isTexture && (!v.image || (v.isDataTexture && !v.image.data)))
const materialsOf = (o) => (Array.isArray(o.material) ? o.material : o.material ? [o.material] : [])

/**
 * 把读失败的贴图从材质上摘掉：留着的话那一面采样到黑色，不是材质本色。摘掉的是自发光贴图时，自发光颜色一起归零——
 * 导出工具给带自发光贴图的材质配的系数多半是 1，贴图没了只剩系数，整个模型会发白光（真机：越界夹具的白立方体）。
 */
export function stripBrokenTextures(root) {
  root.traverse((o) => {
    for (const m of materialsOf(o)) {
      for (const key of Object.keys(m)) {
        if (!brokenTexture(m[key])) continue
        m[key] = null
        if (key === 'emissiveMap' && m.emissive) m.emissive.setRGB(0, 0, 0)
        m.needsUpdate = true
      }
    }
  })
}

/** glTF 读失败的贴图根本不会挂到材质上（GLTFLoader 给 null），只能回头对照 JSON：写了自发光贴图、材质上却没有 → 自发光归零（同上）。 */
export function darkenMissingEmissive(gltf) {
  const defs = gltf?.parser?.json?.materials ?? []
  const assoc = gltf?.parser?.associations
  gltf?.scene?.traverse((o) => {
    for (const m of materialsOf(o)) {
      const def = defs[assoc?.get(m)?.materials]
      if (def?.emissiveTexture && !m.emissiveMap && m.emissive) m.emissive.setRGB(0, 0, 0)
    }
  })
}

/**
 * cfg：页面 config（readConfig()，已确认没有 error）。回 { manager, draco, meshopt, load(), settle(root), missing() }。
 * load() 只读模型本身；settle(root) 等所有贴图请求结束、把坏贴图从材质上摘掉；missing() 是没找到的贴图 / 材质库个数。
 */
export function createModelLoading(cfg) {
  const base = dirUrl(cfg.fileUrl)
  const failed = new Set()
  let skipped = 0 // KTX2 贴图（读取器不认，计入缺图）与越界的材质库

  const manager = new LoadingManager()
  // 进行中的请求数：FBX / OBJ 的贴图在 parse 里同步发出、异步到达，读取器回调时还没到齐；等它归零再数缺图、再报就绪
  let inflight = 0
  let waiters = []
  const itemStart = manager.itemStart
  const itemEnd = manager.itemEnd
  manager.itemStart = (url) => {
    inflight++
    itemStart(url)
  }
  manager.itemEnd = (url) => {
    inflight = Math.max(0, inflight - 1)
    itemEnd(url)
    if (inflight === 0) {
      const w = waiters
      waiters = []
      for (const fn of w) fn()
    }
  }
  // 主文件失败走 load() 的 reject（报错误码）；包里的解码器失败不是「贴图没找到」
  manager.onError = (url) => {
    if (url !== cfg.fileUrl && !String(url).startsWith(cfg.libBase)) failed.add(url)
  }
  manager.addHandler(/\.tga$/i, new TGALoader(manager))

  const draco = new DRACOLoader(manager)
  draco.setDecoderPath(cfg.libBase + 'draco/')
  draco.setDecoderConfig({ type: 'wasm' })

  const fileLoader = (type) => new FileLoader(manager).setResponseType(type)

  async function loadGltf() {
    const loader = new GLTFLoader(manager)
    loader.setDRACOLoader(draco)
    loader.setMeshoptDecoder(MeshoptDecoder)
    // 同名插件替换掉内置的 KHR_texture_basisu：没有 KTX2 转码器时内置的会让整份文件失败（extensionsRequired）。
    // 有 PNG / JPG 回退图（textureDef.source）→ 交给默认读法；只有 KTX2 → 这张贴图当作没有（缺图 +1），模型照常
    loader.register((parser) => ({
      name: 'KHR_texture_basisu',
      loadTexture(index) {
        const def = parser.json.textures?.[index]
        if (!def?.extensions?.KHR_texture_basisu || def.source !== undefined) return null
        skipped++
        return Promise.resolve(null)
      }
    }))
    const gltf = await loader.loadAsync(cfg.fileUrl)
    darkenMissingEmissive(gltf)
    return gltf.scene ?? gltf.scenes?.[0] ?? new Group()
  }

  async function loadFbx() {
    const buf = await fileLoader('arraybuffer').loadAsync(cfg.fileUrl)
    // FBXLoader 对 `textures\wood.png` 只取 basename；按文件里写的相对路径改写回子目录（companions.mjs）
    const remap = fbxBasenameRemap(fbxTextureNames(new Uint8Array(buf)))
    if (remap.size) manager.setURLModifier((u) => remapFbxUrl(u, base, remap))
    return new FBXLoader(manager).parse(buf, base)
  }

  async function loadObj() {
    const text = await fileLoader('text').loadAsync(cfg.fileUrl)
    const obj = new OBJLoader(manager)
    const lib = mtllibOf(text)
    let materials = null
    if (lib) {
      const url = companionUrl(base, lib)
      if (!url) skipped++
      else {
        try {
          materials = await new MTLLoader(manager).setResourcePath(base).loadAsync(url)
          materials.preload()
          obj.setMaterials(materials)
        } catch {
          materials = null // 取不到 / 读不了：manager.onError 已经记了缺失，模型用默认材质
        }
      }
    }
    const group = obj.parse(text)
    if (!materials) group.traverse((o) => { if (o.isMesh) o.material = neutralMaterial() })
    return group
  }

  async function loadStl() {
    const buf = await fileLoader('arraybuffer').loadAsync(cfg.fileUrl)
    const geo = new STLLoader(manager).parse(buf)
    return new Mesh(geo, neutralMaterial(geo.hasColors ? { vertexColors: true } : {}))
  }

  const byFormat = { glb: loadGltf, gltf: loadGltf, fbx: loadFbx, obj: loadObj, stl: loadStl }

  return {
    manager,
    draco,
    meshopt: MeshoptDecoder,
    load() {
      const fn = byFormat[cfg.format]
      if (!fn) return Promise.reject(new Error('unsupported format ' + cfg.format))
      return fn()
    },
    /** 等所有请求结束（最多 SETTLE_TIMEOUT_MS），再把读失败的贴图从材质上摘掉——留着的话那一面是黑的，不是材质本色。 */
    async settle(root) {
      if (inflight > 0) {
        let timer
        await Promise.race([new Promise((r) => waiters.push(r)), new Promise((r) => { timer = setTimeout(r, SETTLE_TIMEOUT_MS) })])
        clearTimeout(timer)
      }
      stripBrokenTextures(root)
    },
    missing() {
      return failed.size + skipped
    }
  }
}
