// 手机读文件的三个上限（2026-10-06 放宽）。**只有这一处**：桌面服务、验收脚本、文案里的数字都从这里来，
// 别在别处再写一遍字面量（原先 512KB / 6MB / 8MB 散在 server.ts、两份词典、iOS 字典里，改一个漏三个）。
//
// 放宽的依据：整份文件是 base64 塞进一条 JSON 一次回给手机（局域网 / 隧道都只是搬字节），
// 主进程里同时有 原文件 + base64 + JSON 三份（≈ 文件大小 × 3.4），30MB 图片约 100MB 瞬时占用，可以接受；
// 再往上就该做分块 / Range 了，那是另一件事，不靠把这个数继续调大。

const MB = 1024 * 1024

/** 文本类：超了截断并明说（不静默截）。手机上是等宽 Text，太大会卡，所以比 HTML / 图片保守 */
export const PHONE_MAX_TEXT = 2 * MB
/** 本地 HTML 报告：常把截图 base64 内联，体积大。超了就拒、不截断（截一半的 HTML 是坏页面） */
export const PHONE_MAX_HTML = 20 * MB
/** 图片：手机上看一张几十 MB 的原图没有意义，也占满带宽 */
export const PHONE_MAX_IMAGE = 30 * MB

/** 视频走隧道（经服务器、按流量计费）时单个文件的上限：超了直接拒，让用户回到同一 Wi-Fi 再看。
 *  局域网不限（不经服务器、不花流量）。2026-10-17：隧道服务器出网 342 Mbps、计费方式未确认，所以保守 */
export const PHONE_VIDEO_TUNNEL_MAX = 200 * MB
/** 走隧道时单张图片的上限（2026-11-13）。比视频那条低一档：图片是「一屏好多张」而不是「一次一个」，
 *  而且隧道那段字节全过自建服务器。局域网不设这道闸（走 PHONE_MAX_IMAGE 的通用上限就够）。
 *  **先给个保守值**：真实的重复查看率与一屏张数还没量到（见方案「没量到的」），上线后再按实际调。 */
export const PHONE_IMAGE_TUNNEL_MAX = 8 * MB
/** PDF（2026-12-23）：手机要整份取到内存里才能显示，局域网也有上限；走外网再低一档 */
export const PHONE_MAX_PDF = 100 * MB
export const PHONE_PDF_TUNNEL_MAX = 30 * MB
/** 同时在播的视频流上限（整台电脑）：每条流占一个文件句柄和一段磁盘带宽，手机端正常同时 1~2 条 */
export const PHONE_MAX_VIDEO_STREAMS = 4

/** 给文案用的整数 MB 数 */
export const mbOf = (bytes: number): number => Math.round(bytes / MB)
