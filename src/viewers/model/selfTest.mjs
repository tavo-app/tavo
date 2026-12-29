// 解码器自检（计划层取法 18，__fp.selfTest()）：不为造压缩夹具加编码器依赖，只证明两件事在查看器页里成立——
//   Draco：DRACOLoader 从包里取到 wrapper + wasm、在 blob worker 里编译并初始化了模块、真读了字节；
//   meshopt：MeshoptDecoder 的内嵌 wasm 在查看器页 CSP（'wasm-unsafe-eval'）下实例化，并把一段手写的合法数据解成已知字节。
// 「真实 Draco 压缩文件」不在这里验，汇报里列为未验证项。

/**
 * 只有头的 Draco 网格：魔数 DRACO、版本 2.2、编码类型 1（三角网格）、方法 1（edgebreaker）、标志 0。
 * 解码器认得出「这是网格」，再报 `Decoding failed: Failed to initialize the decoder.`——没跑起来的解码器说不出这句。
 * 每次给一份新的：DRACOLoader 会把它 transfer 给 worker。
 */
export const DRACO_PROBE = () => new Uint8Array([0x44, 0x52, 0x41, 0x43, 0x4f, 2, 2, 1, 1, 0, 0]).buffer

/**
 * meshopt 顶点流 v0（1 个顶点、4 字节）：头 0xA0 + 每字节一个全零的组头 + 32 字节尾巴，尾巴最后 4 字节是「上一个顶点」，
 * 增量全是 0，所以解出来就是这 4 个字节。
 */
export const MESHOPT_PROBE = Object.freeze({
  count: 1,
  size: 4,
  expect: [11, 22, 33, 44],
  bytes() {
    const b = new Uint8Array(1 + 4 + 32)
    b[0] = 0xa0
    b.set(this.expect, b.length - 4)
    return b
  }
})

function withTimeout(p, ms) {
  let timer
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve({ timeout: true }), ms) })
  return Promise.race([p, late]).finally(() => clearTimeout(timer))
}

async function dracoOk(draco, ms) {
  const r = await withTimeout(new Promise((resolve) => {
    try {
      draco.parse(DRACO_PROBE(), () => resolve({ decoded: true }), (e) => resolve({ error: e }))
    } catch (e) {
      resolve({ error: e })
    }
  }), ms)
  const msg = r && r.error && typeof r.error === 'object' ? String(r.error.error ?? r.error.message ?? '') : ''
  return /^THREE\.DRACOLoader: Decoding failed:/.test(msg)
}

async function meshoptOk(meshopt, ms) {
  try {
    const ready = await withTimeout(Promise.resolve(meshopt.ready).then(() => ({ ready: true })), ms)
    if (!ready.ready || meshopt.supported !== true) return false
    const out = new Uint8Array(MESHOPT_PROBE.count * MESHOPT_PROBE.size)
    meshopt.decodeGltfBuffer(out, MESHOPT_PROBE.count, MESHOPT_PROBE.size, MESHOPT_PROBE.bytes(), 'ATTRIBUTES')
    return out.every((v, i) => v === MESHOPT_PROBE.expect[i])
  } catch {
    return false
  }
}

/** draco：DRACOLoader 实例（页面里那一个，setDecoderPath 指到包里）；meshopt：MeshoptDecoder。从不 reject。 */
export async function runDecoderSelfTest({ draco, meshopt }, { timeoutMs = 15000 } = {}) {
  const [d, m] = await Promise.all([dracoOk(draco, timeoutMs), meshoptOk(meshopt, timeoutMs)])
  return { draco: d, meshopt: m }
}
