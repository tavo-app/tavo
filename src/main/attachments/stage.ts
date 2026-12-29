// src/main/attachments/stage.ts
// 把一个文件放进「对话附件」：cwd 内的原地引用，cwd 外（含访达拖入的、粘贴的位图）拷进暂存区。
//
// 暂存区布局：<root>/<key>/<时间戳-序号>/<清洗后的原名>；文件 0444、<时间戳-序号> 目录 0555、<key> 目录平时 0555。
// 为什么只读：被 --add-dir 放行的目录 Claude 是**可写**的（探针 12），只读副本让 AI 改了副本还报「完成」的事发生不了；
// 目录只读还能挡住往里新建 .claude/skills（被加入的目录里的 skills 会被 Claude 加载，实测 9）。只是纵深防御——同一用户权限的进程总能 chmod，
// Windows 上目录的只读属性不生效，所以 addDirsFor 每次 spawn 前还会清掉 <key> 里的异物。
// 拷贝**不在 <key> 里做**：先落到 <root>/.incoming/<id>/，拷完设好只读，再用 moveIntoKeyDir 同步地整体移进去——<key> 可写的窗口是微秒级。
// 创建一律带 O_EXCL（copyFile 的 COPYFILE_EXCL / writeFile 的 'wx'）；源文件在判定与拷贝之间被换掉的竞态：拷完比对 dev / ino / size，
// 再对**拷出来的副本**重判一次私钥。
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  ATTACH_LIMITS,
  ATTACH_MAX_PASTE_BYTES,
  classifyKind,
  sanitizeFileName,
  type Attachment,
  type AttachmentOrigin
} from '../../shared/attachments.ts'
import type { StageErrorCode } from '../../shared/attachmentsIpc.ts'
import type { Platform } from '../fileAccess/fsReadGuard.ts'
import { looksLikePrivateKey, refuseReason, sensitiveNameHint } from './credentials.ts'
import { moveIntoKeyDir, withCopySlot, withKeyLock } from './fsutil.ts'
import { ensureRoot, incomingPath, INCOMING_DIR, resolveInStaging } from './guard.ts'

export interface StageCtx {
  root: string
  /** os.homedir()、os.userInfo().homedir 与 applicationHome()（Lab 隔离时三者可能不同），凭证目录判定都算 */
  homes: readonly string[]
  platform: Platform
  /** 应用自己的数据目录（userData）：整棵拒收（里面有手机配对私钥、令牌、Cookie）。暂存根也在里面，一并被挡（重新附上用 srcPath，不用副本路径） */
  denyRoots?: readonly string[]
  now?: () => number
  newId?: () => string
  /** 拷贝实现，测试注入失败用；默认 copyFile(COPYFILE_EXCL | COPYFILE_FICLONE)——能克隆就克隆（APFS 秒级），拷不了回退成真拷贝 */
  copy?: (from: string, to: string) => Promise<void>
}

export type StageSource =
  | { kind: 'path'; path: string; cwd: string }
  /** 暂存区里已登记的副本（service.adopt 按索引查出来、过了 resolveInStaging）：再拷一份到这个 key。
   *  **只有它跳过 denyRoots**（暂存根在 userData 里）；私钥 / 大小 / 类型照判，并且解析出来的真实路径必须正好是它 */
  | { kind: 'staged'; path: string; srcPath?: string }
  /** record = 主进程自己生成的对话记录（换 agent 的交接用）：只有它能不是图片。渲染层递来的字节不带这个标记 */
  | { kind: 'bytes'; name: string; bytes: Uint8Array; record?: true }

export interface StagedAttachment extends Attachment {
  key: string
  stagedAt: number
  /** 暂存副本在 <root>/<key>/ 下的相对路径（`<时间戳-序号>/<文件名>`）；原地引用的没有 */
  rel?: string
}

export type StageOutcome = { ok: true; attachment: StagedAttachment } | { ok: false; code: StageErrorCode; name: string }

/** 路径里有引号 / 换行 / 控制字符 / 行段分隔符 / bidi 控制的，会直接进模型的提示词（文件名注入）——这类一律走暂存，用清洗后的名字 */
export const UNCLEAN_PATH = /["\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/
const pad = (n: number): string => String(n).padStart(2, '0')
function stamp(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}
let counter = 0

const defaultCopy = (from: string, to: string): Promise<void> =>
  fs.promises.copyFile(from, to, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)

async function readHead(file: string, max = 64 * 1024): Promise<Uint8Array> {
  const fh = await fs.promises.open(file, 'r')
  try {
    const buf = Buffer.alloc(max)
    const { bytesRead } = await fh.read(buf, 0, max, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}

export async function stageOne(ctx: StageCtx, key: string, origin: AttachmentOrigin, src: StageSource): Promise<StageOutcome> {
  const now = ctx.now ?? Date.now
  const newId = ctx.newId ?? randomUUID
  const rawName = src.kind === 'bytes' ? src.name : path.basename(src.path)
  const name = sanitizeFileName(rawName)
  const fail = (code: StageErrorCode): StageOutcome => ({ ok: false, code, name })
  // 放在对象里：下面的异步回调给它赋值，直接用局部变量的话 TS 在 catch 里会把它收窄成 null
  const st: { incoming: string | null } = { incoming: null }
  try {
    ensureRoot(ctx.root)
    const keyG = resolveInStaging(ctx.root, key)
    if (!keyG.ok) return fail('bad-key')

    // ① 来源：真实路径 / 字节、大小、凭证
    let real = ''
    let size: number
    let head: Uint8Array
    let srcStat: fs.Stats | null = null
    if (src.kind !== 'bytes') {
      try {
        real = await fs.promises.realpath(src.path)
      } catch (e) {
        return fail((e as NodeJS.ErrnoException).code === 'ENOENT' ? 'not-found' : 'io')
      }
      // 登记的是真实文件：中途被换成符号链接 → 解析出来不是它，拒
      if (src.kind === 'staged' && real !== src.path) return fail('io')
      srcStat = await fs.promises.stat(real)
      if (srcStat.isDirectory()) return fail('is-dir')
      if (!srcStat.isFile()) return fail('not-file')
      if (srcStat.size > ATTACH_LIMITS.maxFileBytes) return fail('too-big')
      size = srcStat.size
      head = await readHead(real)
      const refused = refuseReason(real, head, src.kind === 'staged' ? { homes: ctx.homes, platform: ctx.platform } : ctx)
      if (refused) return fail(refused)
    } else {
      if (!src.bytes.byteLength) return fail('empty')
      if (src.bytes.byteLength > ATTACH_MAX_PASTE_BYTES) return fail('too-big')
      size = src.bytes.byteLength
      head = src.bytes.subarray(0, 64 * 1024)
      if (looksLikePrivateKey(head)) return fail('private-key')
      // 没有路径的来源只收光栅图（粘贴的位图 / 网页里拖出来的图），别的类型一律不收
      if (!src.record && classifyKind(name, head) !== 'image') return fail('not-file')
    }
    const kind = classifyKind(name, head)
    const warn = sensitiveNameHint(rawName) ? ({ warn: 'sensitive' } as const) : {}

    // ② cwd 内（会话的真实 cwd）且路径干净 → 原地引用，不拷
    if (src.kind === 'path') {
      let realCwd: string | null = null
      try {
        realCwd = await fs.promises.realpath(src.cwd)
      } catch {
        realCwd = null
      }
      if (realCwd && real.startsWith(realCwd + path.sep) && !UNCLEAN_PATH.test(real)) {
        return { ok: true, attachment: { id: newId(), key, stagedAt: now(), path: real, name, size, kind, origin, staged: false, ...warn } }
      }
    }

    // ③ 拷进暂存：先落到 .incoming（不在任何被放行的目录里），同一个 key 串行、全局最多 2 个拷贝同时跑
    const att = await withCopySlot(async () => {
      const id = randomUUID()
      st.incoming = incomingPath(ctx.root, id)
      await fs.promises.mkdir(path.join(ctx.root, INCOMING_DIR), { recursive: true, mode: 0o700 })
      await fs.promises.mkdir(st.incoming, { mode: 0o700 })
      const tmpFile = incomingPath(ctx.root, id, name)
      if (src.kind !== 'bytes') {
        await (ctx.copy ?? defaultCopy)(real, tmpFile)
        const copied = await fs.promises.stat(tmpFile)
        if (copied.size !== size) throw new Error('size-mismatch')
        // 判定与拷贝之间源文件被换掉了？拷完比对 dev / ino / size；再对副本重判一次私钥
        const again = await fs.promises.stat(real)
        if (srcStat && srcStat.ino !== 0 && (again.ino !== srcStat.ino || again.dev !== srcStat.dev || again.size !== srcStat.size)) throw new Error('source-changed')
        if (looksLikePrivateKey(await readHead(tmpFile))) throw new Error('private-key')
      } else {
        await fs.promises.writeFile(tmpFile, src.bytes, { flag: 'wx', mode: 0o444 })
      }
      await fs.promises.chmod(tmpFile, 0o444)
      // 同一个 key 串行：选时间戳-序号、同步移进去
      return withKeyLock(key, async () => {
        const t = now()
        let sub = ''
        for (let i = 0; i < 1000 && !sub; i++) {
          const candidate = `${stamp(t)}-${++counter}`
          if (!fs.existsSync(path.join(keyG.path, candidate))) sub = candidate
        }
        if (!sub) throw new Error('no-slot')
        const dest = path.join(keyG.path, sub)
        const g = resolveInStaging(ctx.root, key, sub, name)
        if (!g.ok) throw new Error('guard')
        moveIntoKeyDir(keyG.path, st.incoming!, dest)
        st.incoming = null
        const staged: StagedAttachment = {
          id: newId(), key, stagedAt: t, path: g.path, name, size, kind, origin, staged: true, ...warn,
          ...(src.kind === 'path' ? { srcPath: real } : src.kind === 'staged' && src.srcPath ? { srcPath: src.srcPath } : {}),
          rel: `${sub}/${name}`
        }
        return staged
      })
    })
    return { ok: true, attachment: att }
  } catch (e) {
    if (st.incoming) {
      // 半截的 .incoming/<id> 清掉，不留残渣
      await fs.promises.chmod(st.incoming, 0o755).catch(() => undefined)
      await fs.promises.rm(st.incoming, { recursive: true, force: true }).catch(() => undefined)
    }
    return fail((e as Error)?.message === 'private-key' ? 'private-key' : 'io')
  }
}
