// 查看器沙盒分区与 guest 的闸（文件预览适配器 Task 4 修补轮，评审裁定 T4-2 / T4-5）——零 electron，`node --test` 用假对象跑（viewerGuest.test.ts）。
//
// 查看器页一旦被恶意 PDF / 3D 打穿，能读的只有自己那份文件与伴随资源（一次性票据 + 会话号，viewerHandler.ts），但读到的东西得有路带出去。
// CSP 只管子资源；页面跳走、开窗、WebRTC 都不归它管。所以查看器住在自己的内存分区 VIEWER_PARTITION（shared/filePreview.ts）里：
//   - 会话层（viewerProtocol.ts 在启动时装一次）：死代理（localPageSession.sealSession：一切 TCP 出站——含 TURN over TCP、about:blank iframe
//     里拿到的 RTCPeerConnection——都连到 127.0.0.1:1 失败，loopback 也拉进代理）+ 网络闸 viewerRequestAllowed（只认 easview / data / blob，
//     file: 这类不走代理的也挡掉）+ 权限一律拒 + 拒下载；easview 协议处理器只装在这个会话上，封好之前一律空 404（untilSealed）。
//   - guest 层（index.ts 的 web-contents-created 里这个分区的分支调 guardViewerGuest，开窗处理器一律 deny）：
//     WebRTC 创建时就 'disable_non_proxied_udp'（UDP 不走代理 = 不发；TCP 走死代理 = 连不上）；页面自己发起的导航
//     （will-frame-navigate 主框架与子框架 / will-navigate / will-redirect）只放行「当前就是这个 easview 页、目标还是它自己」，其余取消。
//     宿主设 src 是浏览器发起的导航，不经这些事件，首次加载不受影响。不碰 will-attach-webview / webviewGuard。
const VIEWER_PREFIX = 'easview:'
const isViewerUrl = (u: string): boolean => u.toLowerCase().startsWith(VIEWER_PREFIX)

export interface ViewerGuestLike {
  getURL(): string
  setWebRTCIPHandlingPolicy(policy: 'disable_non_proxied_udp'): void
  on(event: 'will-frame-navigate' | 'will-navigate' | 'will-redirect', listener: (e: { url: string; preventDefault(): void }) => void): unknown
}

/**
 * 沙盒分区里的 guest 只许「重进当前地址」；current 是 getURL()，别的一律不放。
 * 实际保证比字面松一点（终审 T4-m3）：页面能先用 history.pushState 把当前地址改成**同源**的别的路径再跳，所以真正守住的是
 * 「跳不出 easview://v 这个源」——page 路由要一张没用过的票据（guest 领不到，用过的 404），f / lib 只给本会话本来就读得到的东西；
 * http(s) / file / 别的协议永远进不来。
 */
export function viewerGuestMayNavigate(current: string, target: string): boolean {
  return isViewerUrl(current) && target === current
}

/** 沙盒会话的网络闸：只放 easview（自家协议处理器）、data、blob。http(s) / ws / file / 别的自定义协议一律取消。 */
export function viewerRequestAllowed(url: string): boolean {
  return /^(easview|data|blob):/i.test(url)
}

/** 会话还没封好（死代理没设上）之前，协议处理器一律回空 404——封不上就打不开，绝不降级成不封。 */
export function untilSealed(handle: (req: Request) => Promise<Response>, sealed: () => boolean): (req: Request) => Promise<Response> {
  return (req) => (sealed() ? handle(req) : Promise.resolve(new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })))
}

export interface WatchSealOptions {
  timeoutMs: number
  /** 到点还没封好：只打日志，不定终局（终审 I-4）。 */
  onTimeout?: () => void
  /** 封代理抛错：一直不算封好。 */
  onError?: (e: unknown) => void
  /** 测试换假时钟。 */
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (t: unknown) => void
}

/**
 * 盯着封代理那一下：**什么时候成功什么时候算封好**（晚于超时也算——untilSealed 每个请求现查 sealed()，晚到的成功置真是收紧之后才放行，
 * 不是降级）；超时只打日志、照旧 404；抛错就一直不算封好。本机网页那边的 sealWithin 是挂载那一刻就要定的，语义不同，别合并（T4-o2）。
 */
export function watchSeal(seal: Promise<unknown>, opts: WatchSealOptions): { sealed(): boolean } {
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const clearTimer = opts.clearTimer ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>))
  let sealed = false
  let settled = false
  const timer = setTimer(() => {
    if (!settled) opts.onTimeout?.()
  }, opts.timeoutMs)
  ;(timer as { unref?: () => void } | null)?.unref?.()
  seal.then(
    () => {
      sealed = true
    },
    (e: unknown) => opts.onError?.(e)
  ).finally(() => {
    settled = true
    clearTimer(timer)
  })
  return { sealed: () => sealed }
}

export function guardViewerGuest(contents: ViewerGuestLike): void {
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  const gate = (e: { url: string; preventDefault(): void }): void => {
    if (!viewerGuestMayNavigate(contents.getURL(), e.url)) e.preventDefault()
  }
  contents.on('will-frame-navigate', gate)
  contents.on('will-navigate', gate)
  contents.on('will-redirect', gate)
}
