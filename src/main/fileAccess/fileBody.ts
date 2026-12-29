// 本地文件 → 响应正文，给自定义协议（easfile / bizone-media / dict-clip / eas-page）用。零 electron。
//
// **别拿 `net.fetch` 去读 file: 地址**（2026-12-22）：图片还没读完就被取消（画布平移、缩放换清晰度都会），Electron 不关那条数据管道，
// 每次永远留下 2MB 起的共享内存，回收也不放；连用七小时攒了 1.4GB。只有大于 2MB 的文件会漏，小文件一次就进管道了。
// 普通文件流取消时会关掉句柄，什么都不留。createReadStream 也读得了 asar 里的文件。
import fs from 'node:fs'
import { Readable } from 'node:stream'

/** `range` 两头都含，同 HTTP Range */
export const fileBody = (file: string, range?: { start: number; end: number }): ReadableStream =>
  Readable.toWeb(fs.createReadStream(file, range)) as unknown as ReadableStream
