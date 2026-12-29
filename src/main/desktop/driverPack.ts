// 操作电脑的驱动组件（Cua Driver，MIT）：不随安装包，第一次用时下载（2026-12-21；零 electron，driverPack.test.ts 直接跑）。
//
// - 版本、大小、SHA256 都钉死在 DRIVER_PINS：换版本 = 改这里，没有「最新版」这回事。
// - 下载的是单个可执行文件的 gzip。压缩包哈希对 → 解开后大小和哈希再对 → 官方开发者签名对，三关都过才改名成正式文件。
// - 按版本分目录：<root>/<版本>/cua-driver；装好新版才删旧版。
// - 每次起驱动前 verified() 重新核对一遍：它拿着辅助功能权限，磁盘上被换过的文件绝不能跑；对不上就删掉、当成没装。
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { gunzip } from 'node:zlib'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { createModelDownload, DownloadFailure, type ModelDownload, type ModelDownloadDeps } from '../voice/modelDownload.ts'

export const DRIVER_VERSION = '0.73.7'
/** 官方签名的开发者团队编号（Cua AI, Inc.） */
export const DRIVER_TEAM = 'YCK386LBJ7'

/** 压缩包：放在 VIEWER_DEPS_ORIGIN（eas.biily.top/deps/）下，scripts/publish-deps.sh 从这里读清单上传 */
export interface DriverGz { file: string; bytes: number; sha256: string }
export interface DriverPin { bytes: number; sha256: string; gz: DriverGz }
// 来源：PyPI 官方 cua_driver-0.73.7-py3-none-macosx_13_0_universal2.whl（sha256 3b3cc02c…fad1a）里的 bin/cua-driver，
// lipo -thin 拆成单芯片，再 gzip -9 -n（不写时间戳，重做一遍逐字节相同）。
export const DRIVER_PINS: Record<string, DriverPin | undefined> = {
  arm64: { bytes: 25_808_832, sha256: '405848fcd20ef52ad1ff156678bf6870c3a2b0f49b9cb542b8174677889f982e',
    gz: { file: 'cua-driver-0.73.7-darwin-arm64.gz', bytes: 11_623_909, sha256: '5fcf8355cccb46c19fb96cd03959cf674fb5859b1511ce13483221b9f875e8ee' } },
  x64: { bytes: 28_916_256, sha256: 'a37a99913146a6dbf87599a547f7172e024d354d987bcaf613a8f3843f53bf01',
    gz: { file: 'cua-driver-0.73.7-darwin-x64.gz', bytes: 12_902_013, sha256: '7ea889c66a49088c41fee13ea41eb61e659a03a76da9f24d284b6661a14bd618' } }
}

export interface DriverPackDeps {
  root: string
  /** 这台机器没有对应的包（Windows、别的芯片）就是 undefined */
  pin: DriverPin | undefined
  /** 压缩包的地址与大小（大小只用来画进度）；带 sha256 就边下边核；没配下载源就是 null */
  source: { url: string; size: number; sha256?: string } | null
  fetch: ModelDownloadDeps['fetch']
  onState: ModelDownloadDeps['onState']
  /** 测试注入；生产用 checkDriverSignature */
  signature?: (file: string) => Promise<boolean>
  idleMs?: number
  version?: string
}
export interface DriverPack extends Omit<ModelDownload, 'start'> {
  /** 这台机器能不能用（有对应的包，也有地方下） */
  available: boolean
  installed(): boolean
  start(): Promise<ReturnType<ModelDownload['state']>>
  /** 起驱动前核对，返回可执行文件路径；没装或对不上返回 null */
  verified(): Promise<string | null>
}

/** 签名要求：苹果签发的开发者证书 + 团队编号对得上。只看「签过名」不够，谁都能签。 */
export async function checkDriverSignature(file: string): Promise<boolean> {
  return await new Promise(resolve => {
    execFile('/usr/bin/codesign', ['--verify', '--strict', '-R', `=anchor apple generic and certificate leaf[subject.OU] = "${DRIVER_TEAM}"`, file],
      { timeout: 15_000, maxBuffer: 64 * 1024 }, error => resolve(!error))
  })
}

const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex')

export function createDriverPack(d: DriverPackDeps): DriverPack {
  const version = d.version ?? DRIVER_VERSION
  const pin = d.pin
  const dir = path.join(d.root, version)
  const bin = path.join(dir, 'cua-driver')
  const gz = path.join(dir, 'cua-driver.gz')
  const signature = d.signature ?? checkDriverSignature
  const installed = (): boolean => {
    try { const st = fs.lstatSync(bin); return !!pin && st.isFile() && st.size === pin.bytes } catch { return false }
  }
  async function good(file: string): Promise<boolean> {
    if (!pin) return false
    const raw = await fsp.readFile(file)
    return raw.length === pin.bytes && sha(raw) === pin.sha256 && await signature(file)
  }

  async function install(): Promise<void> {
    const next = bin + '.new'
    try {
      if (!pin) throw new DownloadFailure('disk')
      const raw = await promisify(gunzip)(await fsp.readFile(gz), { maxOutputLength: pin.bytes }).catch(() => { throw new DownloadFailure('checksum') })
      if (raw.length !== pin.bytes || sha(raw) !== pin.sha256) throw new DownloadFailure('checksum')
      await fsp.rm(next, { force: true })
      await fsp.writeFile(next, raw, { mode: 0o755, flag: 'wx' })
      if (!await signature(next)) throw new DownloadFailure('checksum')
      await fsp.rename(next, bin)
    } catch (e) {
      throw e instanceof DownloadFailure ? e : new DownloadFailure('disk')
    } finally {
      await fsp.rm(next, { force: true }).catch(() => {})
      await fsp.rm(gz, { force: true }).catch(() => {})
    }
    for (const old of await fsp.readdir(d.root).catch(() => [] as string[])) {
      if (old !== version) await fsp.rm(path.join(d.root, old), { recursive: true, force: true }).catch(() => {})
    }
  }

  const download = createModelDownload({
    missing: () => installed() ? [] : [{ url: d.source?.url ?? '', dest: gz, size: d.source?.size ?? 0, sha256: d.source?.sha256 }],
    fetch: d.fetch, onState: d.onState, onReady: install, idleMs: d.idleMs
  })
  const available = !!pin && !!d.source
  return {
    available, installed,
    state: () => download.state(),
    cancel: () => download.cancel(),
    start: async () => available ? await download.start() : download.state(),
    async verified() {
      if (!installed()) return null
      if (await good(bin).catch(() => false)) return bin
      await fsp.rm(bin, { force: true }).catch(() => {})
      return null
    }
  }
}
