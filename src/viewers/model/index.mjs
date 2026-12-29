// 3D 查看器页入口（打进 viewer-model-*.pack 的 viewer.js，由 scripts/build-viewer-deps.mjs 构建；文件预览适配器 Task 5）。
// 跑在 easview://v/page/<票据>（viewer-sandbox 分区，CSP 见 viewerHandler.viewerCsp()）：只能取 easview: / data: / blob:。
//
// 观感（计划层取法 8、spec 第六节 4）：自动取景（frame.mjs）、HemisphereLight + 挂在相机上的 DirectionalLight + RoomEnvironment
// 程序化环境贴图（离线）；OrbitControls 左键转、滚轮 / 捏合拉近、右键或 ⇧ 拖动平移，关阻尼；**按需渲染**（render.mjs）——
// 只在交互、读完、尺寸变化、宿主命令时画一帧，不跑常驻循环、不自动旋转（旧 glb 预览会一直转，这条改变了现有观感）。
// STL 绕 X 转 −90°（CAD 常见 Z 朝上），其余格式不转。
//
// 与宿主的约定（Task 7 用）：window.__fp = { state, code?, frames, cmd(c), camera(), stats(), selfTest(), bounds() }；
// 事件 { t:'state', state } · { t:'error', code } · { t:'textures', missing }（console.info('__fp:' + JSON)，bridge.mjs）。
// 命令 reset / zoomBy / active / theme（bridge.mjs 校验过才到这里）。页面里不存任何东西（所有查看器页同源同会话）。
//
// 出错只报一次（fail）：读完没有任何顶点 → parse（终审 A2）；就绪前画帧抛错 → 按 classifyModelError 报，就绪后只 warn（T5-m5）；
// WebGL 上下文丢了先等 CONTEXT_RESTORE_MS 看能不能恢复（恢复就重建环境贴图、重画一帧），到点没回来报可重试的 context-lost（B3）。
import { WebGLRenderer, Scene, PerspectiveCamera, HemisphereLight, DirectionalLight, PMREMGenerator, Box3, Vector3, Group, SRGBColorSpace, NeutralToneMapping } from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { createBridge, readConfig } from '../shared/bridge.mjs'
import { frameCamera, upAxisRotationX } from './frame.mjs'
import { classifyModelError } from './errors.mjs'
import { createRenderScheduler, watchContextLoss, nothingToDraw } from './render.mjs'
import { createModelLoading } from './loaders.mjs'
import { runDecoderSelfTest } from './selfTest.mjs'

const FOV = 45
/** 视角上报的节流（终审 B1）：拖动中最多 4 次/秒，停下后 250 毫秒内报最后的位置。 */
const VIEW_REPORT_MS = 250
/** 宿主没给 #bg= 时的底色（暗色主题的 --bg）。宿主用 `#bg=<6 位小写十六进制>` 或 theme 命令改。 */
const DEFAULT_BG = '0d0d0d'
const FORMATS = new Set(['glb', 'gltf', 'fbx', 'obj', 'stl'])

const bridge = createBridge()
const fp = globalThis.__fp
const cfg = readConfig()

const stats = { meshes: 0, triangles: 0, texturesMissing: 0 }
let controls = null
let loading = null
let bounds = null
fp.camera = () => (controls ? { theta: controls.getAzimuthalAngle(), phi: controls.getPolarAngle(), radius: controls.getDistance() } : { theta: 0, phi: 0, radius: 0 })
fp.stats = () => ({ ...stats })
fp.selfTest = () => (loading ? runDecoderSelfTest({ draco: loading.draco, meshopt: loading.meshopt }) : Promise.resolve({ draco: false, meshopt: false }))
/** 模型（含朝向）在世界坐标里的包围盒；验收用它看 STL 有没有转过来。 */
fp.bounds = () => bounds

let failed = false
/** 只报第一个错；报过错之后不再报 ready。 */
const fail = (code) => {
  if (failed) return
  failed = true
  bridge.report({ t: 'error', code })
}

const bgFromHash = () => {
  const m = /^#bg=([0-9a-f]{6})$/.exec(location.hash)
  return m ? m[1] : DEFAULT_BG
}

async function main() {
  if (cfg.error) return fail(cfg.error)
  if (cfg.viewer !== 'model' || !FORMATS.has(cfg.format) || typeof cfg.fileUrl !== 'string' || typeof cfg.libBase !== 'string') {
    return fail('unknown')
  }
  bridge.report({ t: 'state', state: 'loading' })

  let renderer
  try {
    renderer = new WebGLRenderer({ antialias: true, powerPreference: 'low-power' })
  } catch {
    return fail('webgl')
  }
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2))
  renderer.outputColorSpace = SRGBColorSpace
  renderer.toneMapping = NeutralToneMapping
  renderer.setClearColor('#' + bgFromHash(), 1)
  const canvas = renderer.domElement
  canvas.style.display = 'block'
  canvas.style.width = '100%'
  canvas.style.height = '100%'
  document.body.appendChild(canvas)

  const scene = new Scene()
  const camera = new PerspectiveCamera(FOV, 1, 0.01, 1000)
  scene.add(camera) // 方向光挂在相机上，相机得在场景里
  // 三样光加起来别把白色材质打爆（真机第一版 0.8 + 1.6 + 环境 1：没贴图的白立方体六个面一片白，看不出形状）
  scene.add(new HemisphereLight(0xffffff, 0x3a3a3a, 0.4))
  const key = new DirectionalLight(0xffffff, 1.0)
  key.position.set(1, 1.2, 0.4) // 相机坐标系：右上方、略靠后，光朝镜头前方打
  key.target.position.set(0, 0, -1)
  camera.add(key, key.target)
  /** 环境贴图是 GPU 上算出来的，上下文恢复后要重算一遍；RoomEnvironment 的几何体与材质用完就放（终审 T5-m8）。 */
  const buildEnvironment = () => {
    const pmrem = new PMREMGenerator(renderer)
    const room = new RoomEnvironment()
    const prev = scene.environment
    scene.environment = pmrem.fromScene(room, 0.04).texture
    room.dispose()
    pmrem.dispose()
    prev?.dispose()
  }
  buildEnvironment()
  scene.environmentIntensity = 0.6

  let readyPending = false
  let readySent = false
  const scheduler = createRenderScheduler({
    raf: (fn) => requestAnimationFrame(fn),
    draw: () => {
      renderer.render(scene, camera)
      fp.frames++
      if (readyPending && !failed) {
        readyPending = false
        readySent = true
        bridge.report({ t: 'state', state: 'ready' }) // 第一帧模型画出来了才算就绪
      }
    },
    // rAF 回调里抛的错 main().catch 接不到：就绪前上报（不然宿主一直「正在打开」到 120 秒超时），就绪后画面已经在了，只记一笔
    onError: (e) => {
      if (!readySent) fail(classifyModelError(e))
      else console.warn('3D viewer: draw failed', e)
    }
  })

  // three 在 webglcontextlost 里已 preventDefault（允许恢复）：先等恢复，到点没回来才报
  const loss = watchContextLoss({
    onTimeout: () => fail('context-lost'),
    onRestored: () => {
      buildEnvironment()
      scheduler.request('restore')
    }
  })
  canvas.addEventListener('webglcontextlost', () => loss.lost())
  canvas.addEventListener('webglcontextrestored', () => loss.restored())

  controls = new OrbitControls(camera, canvas)
  controls.enableDamping = false
  // 终审 B1：视角变了（用户转 / 拉 / 平移，或宿主命令）节流上报 { t:'view', position, target }，宿主记在内存里，静默重开就绪后用 view 命令还原。
  // 就绪后才报；到点读当时的相机（就绪前取景那次 change 不会盖掉宿主刚补发的视角）
  let viewTimer = 0
  const reportViewSoon = () => {
    if (viewTimer) return
    viewTimer = setTimeout(() => {
      viewTimer = 0
      if (readySent && !failed) bridge.report({ t: 'view', position: camera.position.toArray(), target: controls.target.toArray() })
    }, VIEW_REPORT_MS)
  }
  controls.addEventListener('change', () => {
    scheduler.request('input')
    reportViewSoon()
  })
  bridge.onCommand((c) => {
    if (c.type !== 'view') return
    camera.position.fromArray(c.position)
    controls.target.fromArray(c.target)
    controls.update() // 按 min / maxDistance 夹住；会触发 change → 画一帧并回报
    scheduler.request('command')
  })

  const resize = () => {
    const w = document.documentElement.clientWidth
    const h = document.documentElement.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    scheduler.request('resize')
  }
  new ResizeObserver(resize).observe(document.documentElement)
  resize()

  bridge.onCommand((c) => {
    if (c.type === 'reset') {
      controls.reset()
      scheduler.request('command')
    } else if (c.type === 'zoomBy') {
      controls.dollyOut(c.factor) // 距离 ÷ factor：factor 2 = 拉近一倍；受 min / maxDistance 限制
      scheduler.request('command')
    } else if (c.type === 'active') {
      scheduler.setActive(c.value)
      controls.enabled = c.value // 不活跃：指针 / 滚轮不动相机、不请求帧；尺寸变化与命令照画
    } else if (c.type === 'theme') {
      renderer.setClearColor('#' + c.bg, 1)
      scheduler.request('theme')
    } else if (c.type === 'dpr') {
      // 宿主窗口挪到另一块屏（Task 7）：像素比只在启动时取过一次，这里换成新的再按当前尺寸重设画布、画一帧
      renderer.setPixelRatio(Math.min(c.value, 2))
      resize()
    }
  })

  loading = createModelLoading(cfg)
  const object = await loading.load()
  const root = new Group()
  root.add(object)
  root.rotation.x = upAxisRotationX(cfg.format)
  scene.add(root)
  await loading.settle(root)
  root.updateMatrixWorld(true)

  root.traverse((o) => {
    if (!o.isMesh) return
    stats.meshes++
    const g = o.geometry
    stats.triangles += Math.floor((g.index ? g.index.count : g.attributes.position?.count ?? 0) / 3)
  })
  const box = new Box3().setFromObject(root)
  const extent = { min: box.min.toArray(), max: box.max.toArray() }
  // 读取器在垃圾 .obj / ASCII .stl 上不抛错、读出一个没有顶点的场景：报「读不出」，别报就绪留一块空画面（终审 A2）
  const empty = nothingToDraw(extent)
  if (empty) return fail(empty)
  bounds = { ...extent, size: box.getSize(new Vector3()).toArray() }

  const f = frameCamera(extent, FOV, camera.aspect)
  camera.position.fromArray(f.position)
  camera.near = f.near
  camera.far = f.far
  camera.updateProjectionMatrix()
  controls.target.fromArray(f.target)
  controls.minDistance = f.near * 2 // 拉得再近也不穿过近裁剪面
  controls.maxDistance = f.far / 2
  controls.update()
  controls.saveState()

  stats.texturesMissing = loading.missing()
  if (stats.texturesMissing > 0) bridge.report({ t: 'textures', missing: stats.texturesMissing })
  readyPending = true
  scheduler.request('load')
}

main().catch((e) => fail(classifyModelError(e)))
