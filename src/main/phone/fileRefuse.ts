// 手机读文件前的「凭证拦截」。手机是不可信客户端：画板里摆了 .env / 私钥，不等于该让手机看到。
// 复用对话附件、插件拖入那一套判定（attachments/credentials.ts：凭证目录、凭证文件、私钥内容），再加按文件名挡 .env 一类（那边只是「提醒」，这里是「拒绝」）。
// 纯逻辑（只用 node:fs / path），homes / platform / denyRoots 由调用方传入。
import fs from 'node:fs'
import path from 'node:path'
import { refuseReason, sensitiveNameHint, type RefuseReason } from '../attachments/credentials.ts'
import type { Platform } from '../fileAccess/fsReadGuard.ts'

export type PhoneRefuseReason = RefuseReason | 'sensitive-name'

const HEAD_BYTES = 64 * 1024

/** 命中返回原因，放行返回 null。找不到 / 读不了文件不算命中（让后面的读取自己报 read-failed） */
export function phoneRefuse(
  file: string,
  ctx: { homes: readonly string[]; platform: Platform; denyRoots?: readonly string[] }
): PhoneRefuseReason | null {
  let real = file
  try {
    real = fs.realpathSync.native(file)
  } catch {
    return null
  }
  let head: Buffer | null = null
  try {
    // 只对普通文件读内容：命名管道（FIFO）没有写端时 open 会一直阻塞，设备文件读起来没有尽头——
    // 不是普通文件就不读头（私钥内容判不了），路径 / 名字规则照样用
    if (fs.statSync(real).isFile()) {
      const fd = fs.openSync(real, 'r')
      try {
        const buf = Buffer.alloc(HEAD_BYTES)
        const n = fs.readSync(fd, buf, 0, HEAD_BYTES, 0)
        head = buf.subarray(0, n)
      } finally {
        fs.closeSync(fd)
      }
    }
  } catch {
    head = null
  }
  const r = refuseReason(real, head, ctx)
  if (r) return r
  // 软链指向的名字和链接本身的名字都要看：.env 软链到 config.txt，或 config.txt 软链到 .env，都算
  if (sensitiveNameHint(path.basename(real)) || sensitiveNameHint(path.basename(file))) return 'sensitive-name'
  return null
}

/** 对话里一条工具调用（读 / 写 / 编辑）指向的路径能不能给手机看（`execDetail` 用，同一套规则）。
 *  比 phoneRefuse 多几步：相对路径按会话目录 cwd 解（没有 cwd 就只剩按名字看），`~/` 按用户目录展开；
 *  文件已经不在了（写过又删掉的 .env）realpath 失败、phoneRefuse 会直接放行，这里对**字面路径**再过一遍路径规则
 *  （凭证目录 / 应用数据目录 / 私钥扩展名，不读内容）并按名字拦一道。
 *  **只管调用参数里有路径的**——Bash 命令里的 `cat .env` 认不出来，那是已知的限制。 */
export function phoneRefuseExecPath(
  p: string,
  cwd: string | undefined,
  ctx: { homes: readonly string[]; platform: Platform; denyRoots?: readonly string[] }
): PhoneRefuseReason | null {
  if (!p) return null
  const home = ctx.homes[0]
  const abs = p.startsWith('~/') && home ? path.join(home, p.slice(2)) : path.isAbsolute(p) ? p : cwd ? path.resolve(cwd, p) : null
  const why = abs ? phoneRefuse(abs, ctx) ?? refuseReason(path.normalize(abs), null, ctx) : null
  if (why) return why
  return sensitiveNameHint(p.split(/[\\/]/).pop() ?? '') ? 'sensitive-name' : null
}

/** 审批卡的详情是调用参数原文（只遮了密钥正则）。调用指向敏感文件（.env / 私钥 / 凭证目录…）时，详情一律不给手机——
 *  与 execDetail 同一套规则（phoneRefuseExecPath）；标题里只有文件名，保留。路径从参数 JSON 里认（详情可能被截断，所以用正则逐个抠，不整体 parse）。
 *  已知限制：Bash 命令里的 `cat .env` 认不出路径。 */
export function scrubApprovalDetail<T extends { detail: string }>(
  a: T | null,
  cwd: string | undefined,
  ctx: { homes: readonly string[]; platform: Platform; denyRoots?: readonly string[] }
): T | undefined {
  if (!a) return undefined
  const re = /"(?:file_path|filePath|path|notebook_path|notebookPath)"\s*:\s*"((?:[^"\\]|\\.)*)"/g
  for (const m of a.detail.matchAll(re)) {
    let p = m[1]
    try { p = JSON.parse('"' + m[1] + '"') as string } catch { /* 认不出转义就按原样查 */ }
    if (phoneRefuseExecPath(p, cwd, ctx)) return { ...a, detail: '' }
  }
  return a
}
