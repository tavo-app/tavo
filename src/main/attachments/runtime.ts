// electron 绑定层：暂存根（<userData>/attachments）、凭证拒收用的 homes 与 userData、「哪些对话 key 有在线会话」。
// 惰性创建 service 单例，session.ts / agentHistory.ts / ipc.ts 共用同一个。
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { applicationHome } from '../appHome.ts'
import { diag } from '../diagnostics/diagLog'
import { createAttachmentService, type AttachmentService } from './service.ts'

let service: AttachmentService | null = null
let liveKeys: () => ReadonlySet<string> = () => new Set()

/** session.ts 在模块加载时登记：哪些对话 key 现在有会话（在线的一律不清扫）。放回调而不是 import session.ts，避开循环依赖 */
export function setLiveAttachKeys(fn: () => ReadonlySet<string>): void {
  liveKeys = fn
}

export function stagingRoot(): string {
  return path.join(app.getPath('userData'), 'attachments')
}

/** userData 的所有写法：原样 + realpath。被判的路径是 realpath 过的，userData 路径上有符号链接时只比原样会让「整棵拒收」静默失效 */
function userDataRoots(): string[] {
  const raw = app.getPath('userData')
  const roots = [raw]
  try {
    roots.push(fs.realpathSync.native(raw))
  } catch {
    /* 目录还没建出来：只有原样 */
  }
  return [...new Set(roots)]
}

export function getAttachmentService(): AttachmentService {
  service ??= createAttachmentService({
    root: stagingRoot(),
    // 三个主目录都算：Lab 隔离时 applicationHome() 不等于 os.homedir()（见 appHome.ts），sudo / 容器里 userInfo 也可能不同
    homes: [...new Set([os.homedir(), os.userInfo().homedir, applicationHome()])],
    platform: process.platform,
    // 应用自己的数据目录整棵拒收：里面有手机配对的 TLS 私钥、令牌、Cookie。暂存根也在里面，所以「把暂存副本再拖回来」会被挡——
    // 重新附上走条目的 srcPath（原文件），不走副本路径
    denyRoots: userDataRoots(),
    isKeyLive: (key) => liveKeys().has(key),
    // 索引读写失败不能静默：写进 flicker.log（索引坏了会自愈重建，但要留下痕迹）
    onError: (what, err) => diag('m', 'attachments', `${what}: ${err instanceof Error ? err.message : String(err)}`)
  })
  return service
}
