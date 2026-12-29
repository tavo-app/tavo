import { tm } from '../../shared/i18n/current.ts'
import {applicationHome} from '../appHome.ts'
import { guardedHandle } from '../ipcGuard'
import { clipboard, ipcMain, shell } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFile } from 'child_process'
import { fileURLToPath, pathToFileURL } from 'url'
import { createProbeCache, MAX_CANDIDATES, resolveProbePath } from './probePath'

/** 路径探测的结果缓存。**模块级、跨调用共享** —— 每次调用新建一个等于没有缓存，
 *  而这条路径的调用者是「鼠标每划过终端一行一次」。 */
const probeCache = createProbeCache()
import type {
  DirEntry,
  RecentFile,
  TextFileResult,
  ImageFileResult,
  OpResult,
  PathProbe
} from '../../shared/types'
import { guardDir, guardPath, invalidNameReason, realResolve } from './fsGuard'
import { launchKind, sensitiveLocation, sensitiveFileLocation } from './fsReadGuard.ts'
import { validateRasterImage } from '../chatImages/rasterImage.ts'
import { isEditAction } from '../../shared/editMenu.ts'
import { matchesPickerKind, type PickerKind } from '../../shared/pickerKinds.ts'

// 在访达中选中文件：macOS 上 shell.showItemInFolder 有时不把 Finder 带到前台，
// 改用 `open -R` 既能定位文件又能激活 Finder；失败再回退到原 API。
function revealInFinder(target: string): void {
  if (process.platform === 'darwin') {
    // 用绝对路径 /usr/bin/open：从访达启动的打包应用 PATH 受限，'open' 可能找不到
    execFile('/usr/bin/open', ['-R', target], (err) => {
      if (err) shell.showItemInFolder(target)
    })
  } else {
    shell.showItemInFolder(target)
  }
}

/** 两个主目录都算：Lab 隔离时 applicationHome() 不等于 os.homedir()（见 appHome.ts）。 */
const homes = (): string[] => [os.homedir(), applicationHome()]

const MAX_TEXT_BYTES = 2 * 1024 * 1024 // 代码预览上限 2MB，超出截断
const MAX_IMAGE_BYTES = 50 * 1024 * 1024

const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif'
}

// 递归扫描时跳过的目录（依赖 / 构建产物 / 虚拟环境）
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'out',
  'build',
  'release',
  'target',
  'vendor',
  'venv',
  '__pycache__',
  'Pods'
])

export function registerFsHandlers(): void {
  /** 内容读取通道的统一守卫（readTextFile / readImageFile / readBinary）：只收绝对路径；按 realpath 判，
   *  命中凭证目录 / 凭证文件就拒读。合法的项目文件、skill 目录、被打开的图片都不在清单里。 */
  const refuseSensitiveRead = (filePath: unknown): string | null => {
    if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) return tm('errCore.fsGuard.absOnly')
    return sensitiveFileLocation(realResolve(filePath), homes(), process.platform) ? tm('errCore.fs.sensitiveFile') : null
  }

  // 守卫见 fsReadGuard.ts：合法调用方会列项目根外的目录（skill 目录、图片所在目录…），
  // 所以不是根白名单，而是拒绝凭证 / 浏览器资料 / 钥匙串那几类目录。
  // 判定用 realpath（软链指向 ~/.ssh 也算），readdir 仍用原路径 —— 文件树拿 entry.path 当身份，
  // 换成真实路径会让软链进来的项目根整棵树的路径都变掉。
  guardedHandle('fs:readDir', async (_e, dirPath: string): Promise<DirEntry[]> => {
    if (typeof dirPath !== 'string' || !path.isAbsolute(dirPath)) throw new Error(tm('errCore.fsGuard.absOnly'))
    if (sensitiveLocation(realResolve(dirPath), homes(), process.platform)) throw new Error(tm('errCore.fs.sensitiveDir'))
    const dirents = await fs.promises.readdir(dirPath, { withFileTypes: true })
    const entries: DirEntry[] = []
    for (const d of dirents) {
      const full = path.join(dirPath, d.name)
      let isDir = d.isDirectory()
      if (d.isSymbolicLink()) {
        try {
          isDir = (await fs.promises.stat(full)).isDirectory()
        } catch {
          isDir = false
        }
      }
      entries.push({
        name: d.name,
        path: full,
        isDir,
        isHidden: d.name.startsWith('.')
      })
    }
    entries.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
      return a.name.localeCompare(b.name, 'zh-CN', { sensitivity: 'base' })
    })
    return entries
  })

  /** 读原始字节：给渲染层的 WebAudio 解码音频用（视频/音频转录）。
   *  2GB 上限——再大 decodeAudioData 那边也会先撑爆内存，早点说清楚比崩了强。 */
  guardedHandle(
    'fs:readBinary',
    async (_e, filePath: string): Promise<{ ok: boolean; data: ArrayBuffer; error?: string }> => {
      const refused = refuseSensitiveRead(filePath)
      if (refused) return { ok: false, data: new ArrayBuffer(0), error: refused }
      try {
        const st = await fs.promises.stat(filePath)
        if (st.size > 2 * 1024 * 1024 * 1024)
          return { ok: false, data: new ArrayBuffer(0), error: tm('errCore.fs.audioTooBig') }
        const buf = await fs.promises.readFile(filePath)
        return { ok: true, data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) }
      } catch (e) {
        return { ok: false, data: new ArrayBuffer(0), error: e instanceof Error ? e.message : String(e) }
      }
    }
  )

  // 用户自建词库的读写搬去了 src/main/dict.ts（那边还管补全开关和待办队列）。

  // 项目内「最近产生的文件」：递归扫描 + 按创建时间倒序。画布双击插入菜单的「最近」排序用。
  // 跳过依赖/产物目录和隐藏目录——node_modules 一个就能把扫描时间拖到几十秒，且没人想插它。
  const DOC_EXTS = new Set(['md', 'txt', 'html'])
  guardedHandle(
    'fs:recentFiles',
    async (_e, rootPath: string, limit = 60, docsOnly = false): Promise<RecentFile[]> => {
      const out: RecentFile[] = []
      let budget = 20000 // 扫描条目上限：超大仓库别把主进程钉死
      const walk = async (dir: string, depth: number): Promise<void> => {
        if (depth > 8 || budget <= 0) return
        let dirents: fs.Dirent[]
        try {
          dirents = await fs.promises.readdir(dir, { withFileTypes: true })
        } catch {
          return // 没权限就跳过这一支，别整个失败
        }
        for (const d of dirents) {
          if (budget-- <= 0) return
          if (d.name.startsWith('.') || SKIP_DIRS.has(d.name)) continue
          const full = path.join(dir, d.name)
          if (d.isDirectory()) {
            await walk(full, depth + 1)
            continue
          }
          if (!d.isFile()) continue
          // 过滤放在**这里**（扫描时），不能放到最后 slice 之后 ——
          // 这个列表是「按创建时间取前 N」，一次构建就能把名额占满，
          // 要找的报告排在第 80 位根本进不来。在扫描时滤掉非文档，名额才全给文档。
          if (docsOnly && !DOC_EXTS.has((d.name.split('.').pop() ?? '').toLowerCase())) continue
          try {
            const st = await fs.promises.stat(full)
            out.push({
              name: d.name,
              path: full,
              rel: path.relative(rootPath, full),
              time: st.birthtimeMs || st.mtimeMs
            })
          } catch {
            /* 读不到就当没有 */
          }
        }
      }
      await walk(rootPath, 0)
      out.sort((a, b) => b.time - a.time)
      return out.slice(0, limit)
    }
  )

  // 插入选择器「文档 / 多媒体」：**整个根目录**里所有符合类型的文件（不是「最近 60 个里挑」）。
  // 排序由渲染层按当前「文件夹 / 最近」决定，这里只负责找全。扫描边界同 recentFiles：
  // 跳隐藏目录与依赖 / 产物目录；条目与结果各有上限，超大仓库别把主进程钉死。
  guardedHandle(
    'fs:findByKind',
    async (_e, rootPath: string, kind: PickerKind): Promise<RecentFile[]> => {
      if (kind !== 'docs' && kind !== 'media') return []
      const out: RecentFile[] = []
      let budget = 60000
      const MAX_HITS = 8000 // 最多 stat 这么多个命中；超出展示上限（3000）的部分最后按时间留最新的，别让目录顺序把新文件挤掉
      const SHOW_MAX = 3000
      const walk = async (dir: string, depth: number): Promise<void> => {
        if (depth > 12 || budget <= 0 || out.length >= MAX_HITS) return
        let dirents: fs.Dirent[]
        try {
          dirents = await fs.promises.readdir(dir, { withFileTypes: true })
        } catch {
          return
        }
        for (const d of dirents) {
          if (budget-- <= 0 || out.length >= MAX_HITS) return
          if (d.name.startsWith('.') || SKIP_DIRS.has(d.name)) continue
          const full = path.join(dir, d.name)
          if (d.isDirectory()) {
            await walk(full, depth + 1)
            continue
          }
          if (!d.isFile() || !matchesPickerKind(d.name, kind)) continue
          try {
            const st = await fs.promises.stat(full)
            out.push({ name: d.name, path: full, rel: path.relative(rootPath, full), time: st.birthtimeMs || st.mtimeMs })
          } catch {
            /* 读不到就当没有 */
          }
        }
      }
      await walk(rootPath, 0)
      return out.length > SHOW_MAX ? out.sort((a, b) => b.time - a.time).slice(0, SHOW_MAX) : out
    }
  )

  // 写回文本文件（代码预览里的「编辑」用）。先写临时文件再 rename——中途崩了也不会
  // 留下半截内容把用户原文件毁掉。
  guardedHandle(
    'fs:writeTextFile',
    async (_e, filePath: string, content: string): Promise<OpResult> => {
      try {
        // 和 rename/trash/mkdir 那几个走同一道边界：只能写项目根或知识库根之内。
        // 漏了它的话，「所有文件写操作都限制在你自己加过的目录内」这句话就是假的——
        // 这个 handler 面向的是同一个 preload，webview / MCP 场景都够得着它。
        const g = guardPath(filePath)
        // 这个场景（预览里点了「编辑」再保存）值得给条出路：用户多半是从终端链接点开了
        // 项目外的文件，告诉他把那个文件夹加成项目就能编辑，比只说「不允许」有用
        if (!g.ok) return { ok: false, error: tm('errCore.fs.addAsProject', { error: g.error }) }
        const stat = await fs.promises.stat(g.path).catch(() => null)
        if (stat && !stat.isFile()) return { ok: false, error: tm('errCore.fs.notFile') }
        // 只读时读的是前 2MB，写回会截断剩下的——这种文件一律不给存
        if (stat && stat.size > MAX_TEXT_BYTES) return { ok: false, error: tm('errCore.fs.tooBigToEdit') }
        const tmp = g.path + '.eas-tmp'
        await fs.promises.writeFile(tmp, content, 'utf8')
        await fs.promises.rename(tmp, g.path)
        return { ok: true }
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    }
  )

  guardedHandle('fs:readTextFile', async (_e, filePath: string): Promise<TextFileResult> => {
    const refused = refuseSensitiveRead(filePath)
    if (refused) return { ok: false, content: '', truncated: false, binary: false, size: 0, error: refused }
    try {
      const stat = await fs.promises.stat(filePath)
      const fd = await fs.promises.open(filePath, 'r')
      try {
        const readBytes = Math.min(stat.size, MAX_TEXT_BYTES)
        const buf = Buffer.alloc(readBytes)
        await fd.read(buf, 0, readBytes, 0)
        // 简单二进制探测：开头 8KB 内出现 NUL 字节即视为二进制
        const probe = buf.subarray(0, Math.min(8192, buf.length))
        const binary = probe.includes(0)
        return {
          ok: true,
          content: binary ? '' : buf.toString('utf8'),
          truncated: stat.size > MAX_TEXT_BYTES,
          binary,
          size: stat.size
        }
      } finally {
        await fd.close()
      }
    } catch (err) {
      return {
        ok: false,
        content: '',
        truncated: false,
        binary: false,
        size: 0,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  })

  guardedHandle('fs:validateRasterImage', (_e, input: string, roots: string[]) => validateRasterImage(input, roots, { path: guardPath, directory: guardDir }))

  guardedHandle('fs:readImageFile', async (_e, filePath: string): Promise<ImageFileResult> => {
    const refused = refuseSensitiveRead(filePath)
    if (refused) return { ok: false, dataUrl: '', size: 0, error: refused }
    try {
      const ext = path.extname(filePath).toLowerCase()
      const mime = IMAGE_MIME[ext]
      if (!mime) return { ok: false, dataUrl: '', size: 0, error: tm('errCore.fs.imageFormat') }
      const stat = await fs.promises.stat(filePath)
      if (stat.size > MAX_IMAGE_BYTES) {
        return { ok: false, dataUrl: '', size: stat.size, error: tm('errCore.fs.imageTooBig') }
      }
      const buf = await fs.promises.readFile(filePath)
      return {
        ok: true,
        dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
        size: stat.size
      }
    } catch (err) {
      return {
        ok: false,
        dataUrl: '',
        size: 0,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  })

  // 守卫见 fsReadGuard.ts：路径本身无法白名单（终端链接可以指向任何位置），要挡的是
  // 「交给系统打开 = 运行程序」。命中就改为在访达中显示，由用户自己决定。
  // 返回值沿用 shell.openPath 的约定：空串 = 成功，非空 = 错误说明。
  guardedHandle('fs:openPath', async (_e, target: string): Promise<string> => {
    if (typeof target !== 'string' || !path.isAbsolute(target)) return tm('errCore.fsGuard.absOnly')
    const real = realResolve(target)
    const st = await fs.promises.stat(real).catch(() => null)
    if (!st) return tm('errCore.fs.openMissing')
    if (launchKind([target, real], { isDir: st.isDirectory(), isFile: st.isFile(), mode: st.mode }, process.platform)) {
      revealInFinder(real)
      return tm('errCore.fs.openRevealedInstead')
    }
    return shell.openPath(real)
  })

  guardedHandle('fs:showInFolder', (_e, target: string) => {
    revealInFinder(target)
  })

  guardedHandle('fs:rename', async (_e, oldPath: string, newName: string): Promise<OpResult> => {
    try {
      const bad = invalidNameReason(newName)
      if (bad) return { ok: false, error: bad }
      const g = guardPath(oldPath)
      if (!g.ok) return g
      const target = path.join(path.dirname(g.path), newName)
      if (target === g.path) return { ok: true, path: target }
      if (fs.existsSync(target)) return { ok: false, error: tm('errCore.fs.nameExists') }
      await fs.promises.rename(g.path, target)
      return { ok: true, path: target }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  guardedHandle('fs:trash', async (_e, target: string): Promise<OpResult> => {
    try {
      const g = guardPath(target)
      if (!g.ok) return g
      await shell.trashItem(g.path)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  // ── 以下是文件树的 IDE 式操作。共同点：目标路径一律先过守卫，之后只用守卫返回的
  // 真实路径（realpath 解析过、确认在项目/知识库内），不再碰调用方传进来的原始字符串。

  guardedHandle('fs:mkdir', async (_e, parentDir: string, name: string): Promise<OpResult> => {
    try {
      const bad = invalidNameReason(name)
      if (bad) return { ok: false, error: bad }
      const g = guardDir(parentDir)
      if (!g.ok) return g
      const target = path.join(g.path, name)
      // 不用 recursive：那样 name 里带路径分隔符时会静默建出一串深目录。
      // 名字已经被 invalidNameReason 挡掉了斜杠，这里再用非递归兜一层。
      await fs.promises.mkdir(target)
      return { ok: true, path: target }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg.includes('EEXIST')) return { ok: false, error: tm('errCore.fs.nameExists') }
      return { ok: false, error: msg }
    }
  })

  guardedHandle('fs:createFile', async (_e, parentDir: string, name: string): Promise<OpResult> => {
    try {
      const bad = invalidNameReason(name)
      if (bad) return { ok: false, error: bad }
      const g = guardDir(parentDir)
      if (!g.ok) return g
      const target = path.join(g.path, name)
      // 'wx' = 独占创建：目标已存在就直接失败。用 existsSync 先探再写会有竞态，
      // 让内核来保证「不覆盖已有文件」这件事。
      const fh = await fs.promises.open(target, 'wx')
      await fh.close()
      return { ok: true, path: target }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg.includes('EEXIST')) return { ok: false, error: tm('errCore.fs.nameExists') }
      return { ok: false, error: msg }
    }
  })

  /** 移动（拖拽 / 剪切粘贴）。跨目录，所以不能复用 fs:rename —— 那个的目标目录是硬编码的 dirname(oldPath)。 */
  guardedHandle('fs:move', async (_e, src: string, destDir: string): Promise<OpResult> => {
    try {
      const gs = guardPath(src)
      if (!gs.ok) return gs
      const gd = guardDir(destDir)
      if (!gd.ok) return gd
      // 把目录移进它自己的子孙里 → 会把这棵子树从文件系统上摘掉。必须挡。
      if (gd.path === gs.path || gd.path.startsWith(gs.path + path.sep)) {
        return { ok: false, error: tm('errCore.fs.moveIntoSelf') }
      }
      const target = path.join(gd.path, path.basename(gs.path))
      if (target === gs.path) return { ok: true, path: target } // 原地放下，什么都不用做
      if (fs.existsSync(target)) return { ok: false, error: tm('errCore.fs.targetExists') }
      await fs.promises.rename(gs.path, target)
      return { ok: true, path: target }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  /** 复制（复制粘贴 / 复制副本）。目标同名时自动加「副本」后缀，不覆盖、不报错 ——
   *  复制粘贴到同一个目录是很常见的意图，这时报「已存在」等于什么也没干。 */
  guardedHandle('fs:copy', async (_e, src: string, destDir: string): Promise<OpResult> => {
    try {
      const gs = guardPath(src)
      if (!gs.ok) return gs
      const gd = guardDir(destDir)
      if (!gd.ok) return gd
      if (gd.path === gs.path || gd.path.startsWith(gs.path + path.sep)) {
        return { ok: false, error: tm('errCore.fs.copyIntoSelf') }
      }
      const base = path.basename(gs.path)
      const ext = path.extname(base)
      const stem = ext ? base.slice(0, -ext.length) : base
      let target = path.join(gd.path, base)
      // 「foo.ts」→「foo 副本.ts」→「foo 副本 2.ts」…（对齐访达的中文习惯）
      for (let i = 1; fs.existsSync(target); i++) {
        target = path.join(gd.path, `${stem} 副本${i > 1 ? ' ' + i : ''}${ext}`)
      }
      await fs.promises.cp(gs.path, target, { recursive: true, errorOnExist: true, force: false })
      return { ok: true, path: target }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  guardedHandle('clipboard:writeText', (_e, text: string) => {
    clipboard.writeText(text)
  })

  guardedHandle('clipboard:readText', () => clipboard.readText())

  // 剪贴板是否有图片：终端粘贴时据此判断"无文本但有图"，好补发粘贴信号让 Claude Code 读图
  guardedHandle('clipboard:hasImage', () => !clipboard.readImage().isEmpty())

  // 输入框右键菜单（渲染层 ui/EditContextMenu.tsx）：对**发起调用的那个页面**执行标准编辑动作。
  // 只认 shared/editMenu.ts 白名单里的动作名、不收别的参数；调用方限工作台主 frame（guardedHandle）。
  // 粘贴 / 复制交给 Chromium 走真实的 paste / copy 事件，**不要**改成渲染层读剪贴板文本再硬塞进输入框：
  // 对话输入框靠 paste 事件的 clipboardData 接图片，硬塞只能塞文字，菜单粘贴就和 ⌘V 不一样了。
  guardedHandle('edit:exec', (e, action: unknown): boolean => {
    if (!isEditAction(action) || e.sender.isDestroyed()) return false
    const wc = e.sender
    switch (action) {
      case 'undo': wc.undo(); break
      case 'redo': wc.redo(); break
      case 'cut': wc.cut(); break
      case 'copy': wc.copy(); break
      case 'paste': wc.paste(); break
      case 'selectAll': wc.selectAll(); break
    }
    return true
  })

  // 把剪贴板里的图片落盘到 <项目>/assets/img/。截图/复制的图直接粘进项目，
  // 不用先存桌面再拖进来。
  guardedHandle(
    'clipboard:saveImage',
    async (_e, projectPath: string): Promise<{ ok: boolean; error?: string; path?: string }> => {
      try {
        const img = clipboard.readImage()
        if (img.isEmpty()) return { ok: false, error: tm('errCore.fs.clipboardNoImage') }
        if (!projectPath || !path.isAbsolute(projectPath))
          return { ok: false, error: tm('errCore.fs.noProject') }
        const dir = path.join(projectPath, 'assets', 'img')
        await fs.promises.mkdir(dir, { recursive: true })
        // 文件名带时间戳，按名字排序就是按粘贴顺序；秒级重名再补一位序号
        const d = new Date()
        const p2 = (n: number): string => String(n).padStart(2, '0')
        const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`
        let file = path.join(dir, `pasted-${stamp}.png`)
        for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `pasted-${stamp}-${i}.png`)
        await fs.promises.writeFile(file, img.toPNG())
        return { ok: true, path: file }
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    }
  )

  guardedHandle('shell:openExternal', (_e, url: string) => {
    if (/^https?:\/\//.test(url)) return shell.openExternal(url)
    return Promise.resolve()
  })

  // 终端链接解析：把候选路径（绝对 / ~ / file:// / 相对 baseCwd）解析为绝对路径，
  // 仅返回真实存在者，null 表示该候选不是文件/目录（不渲染为链接）。
  guardedHandle(
    'fs:probePaths',
    async (_e, inputs: string[], baseCwd: string): Promise<(PathProbe | null)[]> => {
      const base = baseCwd && path.isAbsolute(baseCwd) ? baseCwd : applicationHome()
      const now = Date.now()
      const helpers = {
        isAbsolute: path.isAbsolute,
        resolve: path.resolve,
        join: path.join,
        home: os.homedir,
        fromFileUrl: fileURLToPath
      }
      // **限个数**：上限不是省事，是止血 —— 渲染层已经限到 15，
      // 但协议上挡不住别的调用方，这里再挡一次
      const list = (inputs ?? []).slice(0, MAX_CANDIDATES)
      return Promise.all(
        list.map(async (input) => {
          const abs = resolveProbePath(input, base, helpers)
          if (!abs) return null
          const cached = probeCache.get(abs, now)
          if (cached) return cached.v
          let v: PathProbe | null = null
          try {
            const st = await fs.promises.stat(abs)
            v = { absPath: abs, isDir: st.isDirectory() }
          } catch {
            // 不存在 / 没权限 / 网络盘超时 —— 都当「不是链接」。
            // **失败也进缓存**：不缓存的话，一行里那些永远不存在的词
            // （命令名、参数）每次 hover 都要再查一遍
            v = null
          }
          probeCache.set(abs, v, now)
          return v
        })
      )
    }
  )
}
