#!/usr/bin/env node
// 按 resources/embed-model/manifest.json 备齐记忆向量召回用的本地模型：
//   · 模型与 tokenizer：从 Hugging Face 按**钉死的 revision** 下载，逐个校 SHA256；
//   · onnxruntime-web 的 WASM：从本仓库 node_modules 里拷（版本由 package-lock 钉住），同样校 SHA256。
//
// 用法：
//   node scripts/fetch-embed-model.mjs            # 缺的就下 / 拷，已有且哈希对的跳过
//   node scripts/fetch-embed-model.mjs --check    # 只校验、不联网；缺文件或哈希不符退出 1
//   EMBED_FETCH_BASE=<镜像前缀> …                  # 整体替换 url 的 origin（如 https://hf-mirror.com）
//
// ── 为什么在这里、而且只在这里联网 ─────────────────────────────────────────────
// · 运行时零出站（docs/architecture/01-系统上下文.md）：worker 里 allowRemoteModels=false、
//   env.fetch 只认这个目录里的文件。**构建时下载只许在这个脚本**，按 manifest 钉的 SHA256 校验，不符就失败。
// · **SHA256 不符就删掉重来**，绝不留下一个「大小对但内容坏」的文件 —— 那种文件下次会被当成缓存跳过。
// · WASM 也校哈希：升级 onnxruntime-web（随 @huggingface/transformers）时这里会红，
//   逼着人显式改 manifest 并重跑回归，而不是悄悄换了推理内核。
//
// 本机首次跑下载约 135MB（模型 + tokenizer；WASM 约 14MB 从 node_modules 拷，随包合计约 150MB）：全局 CLAUDE.md 记着 Clash TUN 会让大文件「连得上传不动」，
// 卡在同一个字节数不动时先按 ~/.claude/playbook/网络排障-代理卡死.md 给 huggingface.co / *.hf.co 加 DIRECT。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIR = path.join(ROOT, 'resources', 'embed-model')
const manifest = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'))
const CHECK_ONLY = process.argv.includes('--check')

const sha256 = (p) =>
  new Promise((res, rej) => {
    const h = crypto.createHash('sha256')
    fs.createReadStream(p).on('data', (d) => h.update(d)).on('error', rej).on('end', () => res(h.digest('hex')))
  })

/** manifest 里的相对路径只许落在 resources/embed-model 里面 */
function inside(rel) {
  const p = path.resolve(DIR, rel)
  if (!p.startsWith(DIR + path.sep)) throw new Error(`manifest 路径越界：${rel}`)
  return p
}

function urlOf(file) {
  const u = `https://huggingface.co/${manifest.model.repo}/resolve/${manifest.model.revision}/${file}`
  const base = process.env.EMBED_FETCH_BASE
  if (!base) return u
  return base.replace(/\/$/, '') + new URL(u).pathname
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** 卡死闸：连续这么久一个字节都没收到 → 中止这次（Clash TUN 下常见「连得上、卡在同一个字节数」）；单个文件总时长也有上限。
 *  中止算一次失败，照常走重试；可用环境变量放宽（慢网 / 镜像） */
const STALL_MS = Number(process.env.EMBED_FETCH_STALL_MS) || 60_000
const OVERALL_MS = Number(process.env.EMBED_FETCH_TIMEOUT_MS) || 30 * 60_000

/** 一次 GET → 落到 part。stall / 总时长任一到点就 abort（fetch 与正在读的 body 一起断），报出哪道闸 */
async function fetchTo(url, part) {
  const ctl = new AbortController()
  let why = ''
  const stop = (reason) => { why = reason; ctl.abort(new Error(reason)) }
  const overall = setTimeout(() => stop(`总时长超过 ${OVERALL_MS / 1000}s`), OVERALL_MS)
  let stall = setTimeout(() => stop(`${STALL_MS / 1000}s 没收到数据`), STALL_MS)
  const kick = () => { clearTimeout(stall); stall = setTimeout(() => stop(`${STALL_MS / 1000}s 没收到数据`), STALL_MS) }
  try {
    const res = await fetch(url, { redirect: 'follow', signal: ctl.signal })
    if (!res.ok || !res.body) return res
    kick()
    await pipeline(Readable.fromWeb(res.body), async function* (src) { for await (const chunk of src) { kick(); yield chunk } }, fs.createWriteStream(part), { signal: ctl.signal })
    return res
  } catch (e) {
    throw why ? new Error(why) : e
  } finally {
    clearTimeout(overall)
    clearTimeout(stall)
  }
}

/** HF 的 CDN 偶发 5xx；只重试瞬时状态码与卡死 / 超时，404/403 直接抛。流式落盘，不把 118MB 攒在内存里。 */
async function download(url, dest) {
  const RETRY_STATUS = new Set([429, 500, 502, 503, 504])
  const DELAYS_MS = [3000, 8000]
  const part = `${dest}.part`
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  let lastErr
  for (let attempt = 0; attempt <= DELAYS_MS.length; attempt++) {
    try {
      const res = await fetchTo(url, part)
      if (res.ok && res.body) return part
      lastErr = new Error(`HTTP ${res.status} ${res.statusText}`)
      if (!RETRY_STATUS.has(res.status) || attempt === DELAYS_MS.length) throw lastErr
    } catch (e) {
      fs.rmSync(part, { force: true })
      if (attempt === DELAYS_MS.length) throw e
      lastErr = e
    }
    console.log(`    …${lastErr.message}，${DELAYS_MS[attempt] / 1000}s 后重试（第 ${attempt + 2} 次）`)
    await wait(DELAYS_MS[attempt])
  }
  throw lastErr
}

/** 一个文件：已存在且 SHA 相同就跳过；--check 下不对就报错；否则取来源、校、就位。 */
async function ensure(entry, acquire) {
  const dest = inside(entry.file)
  const name = path.relative(ROOT, dest)
  if (fs.existsSync(dest) && (await sha256(dest)) === entry.sha256) {
    console.log(`  已就绪 ${name}`)
    return
  }
  if (CHECK_ONLY) throw new Error(`${name} ${fs.existsSync(dest) ? '哈希不符' : '缺失'}`)
  const part = await acquire(dest)
  const got = await sha256(part)
  if (got !== entry.sha256) {
    fs.rmSync(part, { force: true })
    throw new Error(`${name} 校验不符\n  期望 ${entry.sha256}\n  实际 ${got}`)
  }
  fs.renameSync(part, dest)
  console.log(`  ✓ ${name}`)
}

console.log(`[fetch-embed-model] ${manifest.model.repo}@${manifest.model.revision.slice(0, 12)}${CHECK_ONLY ? '（只校验）' : ''}`)
let failed = 0
for (const f of manifest.model.files) {
  try {
    await ensure({ file: path.join(manifest.model.dir, f.path), sha256: f.sha256 }, (dest) => {
      console.log(`  下载 ${f.path}（${(f.size / 1048576).toFixed(1)}MB）…`)
      return download(urlOf(f.path), dest)
    })
  } catch (e) {
    console.error(`  ✗ ${f.path}：${e.message}`)
    failed++
  }
}

for (const w of manifest.wasm.files) {
  try {
    await ensure({ file: path.join(manifest.wasm.dir, w.name), sha256: w.sha256 }, async (dest) => {
      const src = path.join(ROOT, 'node_modules', manifest.wasm.package, w.from)
      if (!fs.existsSync(src)) throw new Error(`node_modules 里没有 ${manifest.wasm.package}/${w.from}（先 npm ci）`)
      const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', manifest.wasm.package, 'package.json'), 'utf8'))
      if (pkg.version !== manifest.wasm.version) {
        throw new Error(`${manifest.wasm.package} 装的是 ${pkg.version}，manifest 钉的是 ${manifest.wasm.version}；升级要显式改 manifest 并重跑向量回归`)
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      const part = `${dest}.part`
      fs.copyFileSync(src, part)
      return part
    })
  } catch (e) {
    console.error(`  ✗ ${w.name}：${e.message}`)
    failed++
  }
}

if (failed) process.exit(1)
console.log('[fetch-embed-model] 就绪')
