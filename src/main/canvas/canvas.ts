import { guardedHandle, guardedOn } from '../ipcGuard'
import { shouldBackup, backupName, prunable } from '../../shared/canvasBackup'
import { app, protocol } from 'electron'
import fs from 'fs'
import path from 'path'
import { declarePrivilegedScheme } from '../privilegedSchemes'
import { thumbFor, thumbTier, thumbable } from './imageThumbs.ts'
import { parseByteRange } from '../byteRange.ts'
import { fileBody } from '../fileAccess/fileBody.ts'
import { canvasDiskStateOf } from './canvasDiskState.ts'
import { prepareSceneWrite } from './canvasCorruptKeep.ts'
import { writeFileAtomic } from '../atomicFile.ts'

// 无限画布场景持久化：整场景（frames/shapes/viewport/viewMode）落一个 JSON。
// 存在 userData（~/Library/Application Support/Eas-Term/canvas.json）——在 .app 外面，
// 所以升级替换 app、关机重启都不会丢。终端节点的 leafId 由渲染层在保存前剥掉（会话相关），
// 重开时按占位重新 spawn 绑定。
const storeFile = (): string => path.join(app.getPath('userData'), 'canvas.json')

// 画布媒体预览：只服务这些媒体扩展名（图片/动图/视频/音频），其它一律拒绝（纵深防御）。
// 扩展名清单的唯一事实源在 shared/mediaExts.ts（零 import、可单测；2026-10-22 从渲染层挪来，渲染层原处转出）；这里是主进程侧的
// easfile:// 白名单，要给出具体 MIME，所以单独一份 —— 两处的扩展名集合必须一致（音频加过来了）。
const MEDIA_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  ogv: 'video/ogg',
  gif: 'image/gif',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  // 音频（2026-09-16：画布新增 <audio> 预览）
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  aiff: 'audio/aiff'
}

// 必须在 app ready 前注册为 privileged（可被 <video>/<img> 以 secure origin 加载、支持流式 range）
export function registerMediaScheme(): void {
  declarePrivilegedScheme({ scheme: 'easfile', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } })
}

export function registerCanvasHandlers(): void {
  guardedHandle('canvas:load', () => {
    try {
      return JSON.parse(fs.readFileSync(storeFile(), 'utf8'))
    } catch {
      return null // 文件不存在或损坏 → 当作空画布
    }
  })
  // 只读：盘上那份是 missing / ok / corrupt（首启落地据此判「读坏了就不落、不存盘」，canvasDiskState.ts）。canvas:load 的契约不变
  guardedHandle('canvas:state', () => ({ state: canvasDiskStateOf(storeFile(), fs) }))

  /** 写画布存档。**返回真的写成没有** —— 调用方（尤其退出前那条同步路径）
   *  要靠它判断能不能放行。以前它无条件当成功，见下面 save-sync 那段。 */
  const writeScene = (scene: unknown): boolean => {
    try {
      fs.mkdirSync(path.dirname(storeFile()), { recursive: true })

      // 盘上那份读坏了 / frames 不是数组：下面的 shouldBackup 会把它算成 0 个 Frame、不备份 —— 先原样留一份再写
      // （canvasCorruptKeep.ts；同一份每进程只留一次，EACCES/EPERM 读不出时放行）。留不下就抛进外层 catch：不覆盖原文件，这次写进 .emergency。
      // 盘上那份只读一次、只解析一次：下面缩水备份要的 Frame 数（读不到 / 坏了算 0）用的是同一份
      const { kept, framesOnDisk } = prepareSceneWrite(storeFile(), fs, Date.now())
      if (kept) console.warn('[canvas] 盘上的存档读不出来，覆盖前已留一份', kept)

      // **覆盖前，如果这次写入让画布大幅缩水，先留一份。**
      //
      // 2026-08-20：一个 React 报错弹出 ErrorBoundary，上面摆着「重置画布并重载」——
      // 人在界面崩了的时候最容易点它，而它就是 save(EMPTY_CANVAS)：
      // 25KB 的布局（20 个 Frame）当场变成 2KB（3 个），**没有备份、不可逆**。
      // 用户丢了所有工作区的节点摆放，projects.json 还在但布局全没了。
      //
      // 判据是「内容缩水」而不是「是不是手动重置」—— 那能一并挡住别的意外清空路径，
      // 不用一条条堵。判定与为什么宁可多备份，见 shared/canvasBackup.ts。
      const next = (scene as { frames?: unknown[] })?.frames
      if (shouldBackup(framesOnDisk, Array.isArray(next) ? next.length : 0)) {
        try {
          fs.copyFileSync(storeFile(), backupName(storeFile(), Date.now()))
          const dir = path.dirname(storeFile())
          const base = path.basename(storeFile())
          for (const f of prunable(fs.readdirSync(dir).filter((n) => n.startsWith(base))))
            fs.rmSync(path.join(dir, f), { force: true })
        } catch (e) {
          // 备份失败不能挡住写入本身 —— 但要留痕，否则「以为有备份其实没有」
          console.error('[canvas] 备份失败', e)
        }
      }

      // 原子写（临时文件 → fsync → rename）：写到一半崩溃 / 断电也不会留下半截的 canvas.json（atomicStores.test.ts 钉着）
      writeFileAtomic(storeFile(), JSON.stringify(scene, null, 2))
      return true
    } catch (e) {
      // **一定要留痕。** 上面那个「备份失败」的 catch 都写了 console.error，
      // 而这处更要紧的反而完全静默 —— 磁盘满 / 权限被改 / 文件被占用（Windows）时，
      // 用户什么都看不到，一整场画布改动就这么没了。
      console.error('[canvas] 写盘失败', storeFile(), e)
      // 换个文件名再试一次：原文件被占用或权限单独出问题时，这一份能救回来。
      // 起个显眼的名字，出事后人能找得到（跟 .bak-* 一样在同一个目录）。
      try {
        writeFileAtomic(`${storeFile()}.emergency`, JSON.stringify(scene, null, 2))
        console.error('[canvas] 原文件写不进去，这次的画布已存到 canvas.json.emergency')
      } catch {
        /* 兜底的兜底也失败：确实写不了盘，返回 false 让调用方知道 */
      }
      return false
    }
  }
  guardedHandle('canvas:save', (_e, scene: unknown) => writeScene(scene))
  // 同步落盘：退出/刷新前(beforeunload)用它,阻塞到写完再放行,杜绝「改完就退,防抖没落盘」丢失。
  guardedOn('canvas:save-sync', (e, scene: unknown) => {
    // **返回真实结果。** 以前这里无条件 `true`，于是「阻塞到写完再放行」
    // 只做到了「阻塞」：写盘失败时渲染层照样收到 true、判定已落盘、放行退出，
    // 这一整场改动无提示无日志地消失（.plans/silent-fail S-08）。
    e.returnValue = writeScene(scene)
  })

  // easfile://media/<base64url(绝对路径)> → 流式返回媒体文件，带正确 Content-Type。
  // 仅限媒体扩展名白名单，避免变成任意文件读取通道。
  protocol.handle('easfile', async (request) => {
    let filePath: string
    try {
      const enc = new URL(request.url).pathname.replace(/^\//, '')
      const b64 = enc.replace(/-/g, '+').replace(/_/g, '/')
      filePath = Buffer.from(b64, 'base64').toString('utf8')
    } catch {
      return new Response('bad request', { status: 400 })
    }
    const ext = path.extname(filePath).slice(1).toLowerCase()
    const mime = MEDIA_MIME[ext]
    if (!mime) return new Response('unsupported media type', { status: 415 })
    if (!path.isAbsolute(filePath) || !fs.existsSync(filePath))
      return new Response('not found', { status: 404 })

    const stat = fs.statSync(filePath)
    const size = stat.size

    // 缩略图档位（画布流畅度 P4，imageThumbs.ts）：?w=256/512/1024/2048 且是够大的位图 → 给一档缩略图；
    // 生成不了（Linux / 失败）就往下走，照旧给原图
    const tier = thumbTier(new URL(request.url).searchParams.get('w'))
    if (tier && thumbable(ext, size)) {
      const t = await thumbFor(filePath, ext, tier, stat)
      if (t) {
        return new Response(fileBody(t.file), { status: 200, headers: { 'Content-Type': t.mime, 'Cache-Control': 'no-cache' } })
      }
    }

    // <video> 靠「有没有收到 206 + Content-Range」判断这个源能不能寻址：能才会在
    // seek / 缓冲跳段时改发 Range 请求；判定不能寻址，就退化成「一条连接从头
    // 读到尾、不可回退」的模式——那种模式下只要连接中途抖一下需要断点续传，
    // 或者用户拖进度条，播放就直接卡死不动（画面还在但再也不走）。
    // 所以带 Range 的请求按区间读文件、答 206 + Content-Range。
    // 正文一律走 fileBody：net.fetch 读本地大文件，中途取消会永远留下共享内存（见 fileAccess/fileBody.ts）。
    const range = request.headers.get('range')
    // 解析抽到 byteRange.ts（本机网页的 eas-page: 处理器共用），行为逐字不变
    const parsed = parseByteRange(range, size)

    if (parsed === 'none') {
      // 没带 Range，或者格式认不出来：整份返回，但要带 Accept-Ranges，
      // 否则 <video> 会把「这次没问我要区间」误判成「这个源根本不支持区间」，
      // 之后就再也不会发 Range 请求了。
      return new Response(fileBody(filePath), {
        status: 200,
        headers: { 'Content-Type': mime, 'Accept-Ranges': 'bytes', 'Content-Length': String(size) }
      })
    }

    if (parsed === 'unsatisfiable') {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    }
    const { start, end } = parsed

    // start/end 已经被 parseByteRange 夹成相对 size 合法的值（再大的数字也夹得住），直接按它读
    return new Response(fileBody(filePath, { start, end }), {
      status: 206,
      headers: {
        'Content-Type': mime,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(end - start + 1),
        'Content-Range': `bytes ${start}-${end}/${size}`
      }
    })
  })
}
