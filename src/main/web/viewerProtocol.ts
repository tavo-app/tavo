// easview 协议的 electron 胶水（文件预览适配器 Task 4）。闸门在 viewerPaths.ts、路由与票据在 viewerHandler.ts、沙盒会话与 guest 的闸在
// viewerGuest.ts（都零 electron、有单测），这里只接线：
// - registerViewerScheme()：ready 之前登记特权（只经 declarePrivilegedScheme，03b「自定义协议特权只能注册一次」；特权对所有 session 生效）。
//   standard（相对地址照常解析）+ secure（安全上下文）+ supportFetchAPI + corsEnabled（查看器页 fetch 自己的文件；Task 0 实测缺 cors 时 fetch 到不了处理器）。
// - registerViewerProtocol()：查看器住**自己的内存分区** VIEWER_PARTITION（评审裁定 T4-5）。启动时把那个会话装一次：
//   权限一律拒（hardenSessionPermissions 'none'）→ 网络闸（只认 easview / data / blob）→ 拒下载 → easview 协议处理器（封好之前一律空 404）
//   → 死代理（localPageSession.sealSession，与本机网页离线会话同一份配置；超时 / 抛错就一直不算封好 = 查看器打不开，绝不降级成不封）。
//   **默认 session 上不装 easview**：主窗口、插件面板、不设分区的 webview 都够不着它。包从 viewerDeps() 单例取；票据与会话号都是 18 字节随机数。
//   两条 IPC：viewer:openTicket(path, viewer) → ViewerTicket（宿主打开查看器前领一次性票据，webview 设 partition=VIEWER_PARTITION、
//   src=viewerPageUrl(ticket)；Task 7 的 HeavyViewer）；viewer:probe(path) → ViewerProbe（只问过不过闸）。真实路径都不回渲染层，两条都进 reads。
//   guest 的导航 / 开窗 / WebRTC 闸在 index.ts 的 web-contents-created（这个分区的分支，排在通用分支之前）。
// Service Worker：easview 的特权里没有 allowServiceWorkers，about:blank iframe 也注册不了，这个会话里起不来 SW。
import { session } from 'electron'
import { randomBytes } from 'node:crypto'
import { guardedHandle } from '../ipcGuard'
import { declarePrivilegedScheme } from '../privilegedSchemes'
import { viewerDeps } from './viewerDeps.ts'
import { openPack } from './viewerPack.ts'
import { createViewerHandler } from './viewerHandler.ts'
import { checkMainFile } from './viewerPaths.ts'
import { untilSealed, viewerRequestAllowed, watchSeal } from './viewerGuest.ts'
import { hardenSessionPermissions } from './webPermissions.ts'
import { sealSession } from './localPageSession.ts'
import { VIEWER_PARTITION, type ViewerProbe } from '../../shared/filePreview.ts'

export const VIEWER_SCHEME = 'easview'
/** 封代理等多久就打一句日志；之后封好照样放行（watchSeal），封不上就一直 404，不降级。 */
const SEAL_TIMEOUT_MS = 3000

/** 必须在 app ready 之前、commitPrivilegedSchemes 之前调（index.ts 顶层那一串）。 */
export function registerViewerScheme(): void {
  declarePrivilegedScheme({ scheme: VIEWER_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } })
}

export async function probeViewerFile(p: unknown): Promise<ViewerProbe> {
  if (typeof p !== 'string') return { ok: false, reason: 'unsupported' }
  const c = await checkMainFile(p)
  if (!c.ok) return c
  return { ok: true, viewer: c.viewer, format: c.format, size: c.size }
}

export function registerViewerProtocol(): void {
  const deps = viewerDeps()
  const viewer = createViewerHandler({
    installed: (id) => deps.installed(id),
    pack: async (id) => {
      try {
        return await openPack(deps.installedPath(id))
      } catch {
        return null // 格式坏了：lib 路由回 404
      }
    },
    nonce: () => randomBytes(18).toString('base64url')
  })
  const sandbox = session.fromPartition(VIEWER_PARTITION)
  hardenSessionPermissions(sandbox, 'none')
  // 这个会话唯一的 onBeforeRequest：index.ts 的通用分支（blockLocalFiles）碰不到它，因为查看器 guest 在那之前就走自己的分支 return 了
  sandbox.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !viewerRequestAllowed(details.url) }))
  sandbox.on('will-download', (event) => event.preventDefault())
  // 封代理（终审 I-4）：什么时候成功什么时候放行（untilSealed 每个请求现查）；超时只打日志、照旧 404，抛错就一直不放行——绝不降级成不封
  const seal = watchSeal(sealSession(sandbox), {
    timeoutMs: SEAL_TIMEOUT_MS,
    onTimeout: () => console.error(`[easview] 查看器会话封代理超过 ${SEAL_TIMEOUT_MS}ms 还没好，封好之前查看器打不开（不降级成不封）`),
    onError: (e) => console.error('[easview] 查看器会话封不上代理，查看器一律打不开（不降级成不封）', e instanceof Error ? e.name : typeof e)
  })
  sandbox.protocol.handle(VIEWER_SCHEME, untilSealed((req) => viewer.handle(req), seal.sealed))
  // 领票记下发起窗口；拆查看器时同一个窗口经 viewer:release 放掉那张票的会话（终审 M-1，别的窗口放不掉）
  guardedHandle('viewer:openTicket', (e, p: unknown, kind: unknown) => viewer.openTicket(p, kind, e.sender.id))
  guardedHandle('viewer:release', (e, ticket: unknown) => viewer.release(ticket, e.sender.id))
  guardedHandle('viewer:probe', (_e, p: unknown) => probeViewerFile(p))
}
