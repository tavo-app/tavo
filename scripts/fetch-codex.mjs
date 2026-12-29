#!/usr/bin/env node
// 按 resources/codex/manifest.json 把 Codex CLI 的原生平台包下到 resources/codex/<os>-<arch>/。
//
// 用法：
//   node scripts/fetch-codex.mjs                # 按当前平台需要的 target（darwin → mac-arm64 + mac-x64）
//   node scripts/fetch-codex.mjs --all          # 三个都下
//   node scripts/fetch-codex.mjs --targets mac-arm64
//   CODEX_FETCH_BASE=<镜像前缀> …                # 整体替换 tarball url 的 origin
//
// 来源是 npm 官方仓库的已发布原生平台包（与 src/main/cliUpdates/packages.ts 同一来源）。
// 做且只做这几件事：
// · **SRI（sha512）不符就整个丢掉**，不留半成品，下次重来；
// · 只取 package/vendor/<triple>/，并按清单去掉 exclude（codex-resources/voice：GStreamer 等 LGPL 库，
//   我们不用语音，去掉不改变 Codex 的行为面，也不引入 LGPL 义务）；其余文件原样；
// · 解包前逐条检查路径（必须在 package/ 下、不含 ..、没有符号链接逃逸）；
// · **可执行位在这里保证**（二进制不入库，没有 git 的 mode 兜底；漏了的症状是 spawn EACCES，且只在打包版出现）；
// · 随包带 Apache-2.0 的 LICENSE 与 NOTICE（Apache-2.0 第 4 条要求再分发时附上）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseTarList, firstUnsafeEntry } from './lib/tarEntries.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIR = path.join(ROOT, 'resources', 'codex')
const manifest = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'))

const argv = process.argv.slice(2)
const pick = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined }

function targets() {
  if (argv.includes('--all')) return Object.keys(manifest.assets)
  const explicit = pick('--targets')
  if (explicit) return explicit.split(',').map((s) => s.trim()).filter(Boolean)
  if (process.platform === 'darwin') return ['mac-arm64', 'mac-x64']
  if (process.platform === 'win32') return ['win-x64']
  return []
}

const urlOf = (u) => {
  const base = process.env.CODEX_FETCH_BASE
  return base ? base.replace(/\/$/, '') + new URL(u).pathname : u
}
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex')

function checkSri(buf, sri) {
  const m = /^sha512-(.+)$/.exec(sri)
  if (!m) throw new Error('清单里的 integrity 不是 sha512-…')
  const got = crypto.createHash('sha512').update(buf).digest('base64')
  if (got !== m[1]) throw new Error(`校验不符\n  期望 ${m[1]}\n  实际 ${got}`)
}

/** 解包前检查：每条都在 package/ 下、不含 ..、没有绝对路径与反斜杠。
 *  列表按 \r?\n 切（Windows 自带的 tar.exe 写 \r\n，见 scripts/lib/tarEntries.mjs）；报错带上具体那一条，JSON.stringify 会把 \r 之类显出来 */
function assertSafeEntries(archive) {
  const list = parseTarList(execFileSync('tar', ['-tzf', archive], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
  const bad = firstUnsafeEntry(list)
  if (bad !== null) throw new Error(`压缩包里有越界或异常路径：${JSON.stringify(bad)}，拒绝解包`)
}

function chmodExec(root) {
  if (process.platform === 'win32') return
  for (const sub of ['bin', 'codex-path']) {
    const d = path.join(root, sub)
    if (!fs.existsSync(d)) continue
    for (const f of fs.readdirSync(d)) fs.chmodSync(path.join(d, f), 0o755)
  }
  const zshBin = path.join(root, 'codex-resources', 'zsh', 'bin')
  if (fs.existsSync(zshBin)) for (const f of fs.readdirSync(zshBin)) fs.chmodSync(path.join(zshBin, f), 0o755)
}

async function ensureTarget(t) {
  const a = manifest.assets[t]
  if (!a) throw new Error(`manifest 里没有 target：${t}`)
  const dest = path.join(DIR, t)
  const stamp = path.join(dest, '.fetched')
  const want = `${manifest.version}:${a.integrity}`
  if (fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === want && fs.existsSync(path.join(dest, a.bin))) {
    if (process.platform !== 'win32') chmodExec(dest)
    console.log(`  已缓存 resources/codex/${t}`)
    return
  }
  console.log(`  下载 ${t}（${a.tarball.split('/').pop()}）…`)
  const buf = await download(a.tarball, t)
  checkSri(buf, a.integrity)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-fetch-'))
  try {
    const archive = path.join(tmp, 'pkg.tgz')
    fs.writeFileSync(archive, buf)
    assertSafeEntries(archive)
    execFileSync('tar', ['-xzf', archive, '-C', tmp, `package/vendor/${a.triple}`], { stdio: 'inherit' })
    const src = path.join(tmp, 'package', 'vendor', a.triple)
    if (!fs.existsSync(path.join(src, a.bin))) throw new Error(`包里没有 ${a.bin}`)
    for (const ex of manifest.exclude ?? []) fs.rmSync(path.join(src, ex), { recursive: true, force: true })
    fs.rmSync(dest, { recursive: true, force: true })
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.cpSync(src, dest, { recursive: true, verbatimSymlinks: true })
    chmodExec(dest)
    fs.writeFileSync(stamp, want)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
  console.log(`  ✓ resources/codex/${t}`)
}

/** 限流（429）、服务端 5xx、断网重试，与 fetch-omp 同一做法（那边只认 502–504）；其余状态（404 等）是清单写错了，当场失败 */
const DELAYS_MS = [2_000, 8_000, 20_000]
async function download(url, what) {
  for (let attempt = 0; ; attempt++) {
    let why, retry = true
    try {
      const res = await fetch(urlOf(url), { redirect: 'follow' })
      if (res.ok) return Buffer.from(await res.arrayBuffer())
      why = `HTTP ${res.status}`
      retry = res.status === 429 || res.status >= 500
    } catch (e) { why = e.message }
    if (!retry || attempt >= DELAYS_MS.length) throw new Error(`${what} ${why}`)
    console.warn(`  ${what} ${why}，${DELAYS_MS[attempt] / 1000}s 后重试`)
    await new Promise((r) => setTimeout(r, DELAYS_MS[attempt]))
  }
}

async function ensureNotice(n) {
  const dest = path.join(DIR, n.file)
  if (fs.existsSync(dest) && sha256(fs.readFileSync(dest)) === n.sha256) { console.log(`  已缓存 ${n.file}`); return }
  const buf = await download(n.url, n.file)
  if (sha256(buf) !== n.sha256) throw new Error(`${n.file} 校验不符`)
  fs.writeFileSync(dest, buf)
  console.log(`  ✓ ${n.file}`)
}

const list = targets()
if (list.length === 0) { console.log(`[fetch-codex] 这个平台（${process.platform}）不分发 Codex，跳过`); process.exit(0) }
console.log(`[fetch-codex] codex ${manifest.version} → ${list.join(', ')}`)
let failed = 0
for (const t of list) { try { await ensureTarget(t) } catch (e) { console.error(`  ✗ ${t}：${e.message}`); failed++ } }
for (const n of manifest.notices) { try { await ensureNotice(n) } catch (e) { console.error(`  ✗ ${n.file}：${e.message}`); failed++ } }
if (failed) process.exit(1)
console.log('[fetch-codex] 就绪')
