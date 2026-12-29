// src/main/attachments/testkit.ts —— 只给这个目录的测试用的小工具（不被产品代码 import）
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const POSIX = process.platform !== 'win32'
export const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const B64 = 'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZWQyNTUxOQAAACD'
export const PEM_TEXT = `-----BEGIN OPENSSH PRIVATE KEY-----\n${B64}\n${B64}\n${B64}\n-----END OPENSSH PRIVATE KEY-----\n`
export const PEM = new TextEncoder().encode(PEM_TEXT)

/** 带合法 IHDR 的 PNG（imageSize 读得出宽高），补零到 size 字节 */
export function pngOf(w: number, h: number, size = 33): Uint8Array {
  const b = new Uint8Array(Math.max(size, 33))
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  const dv = new DataView(b.buffer)
  dv.setUint32(8, 13)
  b.set([0x49, 0x48, 0x44, 0x52], 12)
  dv.setUint32(16, w)
  dv.setUint32(20, h)
  return b
}
export const isRoot = (): boolean => process.getuid?.() === 0

/** 每个测试一个临时世界：root（暂存根）、cwd（项目）、elsewhere（项目外）、home（假的用户主目录）。全部 realpath 过 */
export function world(): { base: string; root: string; cwd: string; elsewhere: string; home: string; cleanup: () => void } {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'eas-attach-')))
  const w = { base, root: path.join(base, 'attachments'), cwd: path.join(base, 'project'), elsewhere: path.join(base, 'elsewhere'), home: path.join(base, 'home') }
  for (const d of [w.cwd, w.elsewhere, w.home]) fs.mkdirSync(d, { recursive: true })
  return {
    ...w,
    cleanup: () => {
      // 暂存副本是只读目录，删之前放开
      const walk = (p: string): void => {
        try {
          const st = fs.lstatSync(p)
          if (st.isDirectory()) {
            fs.chmodSync(p, 0o755)
            for (const e of fs.readdirSync(p)) walk(path.join(p, e))
          }
        } catch { /* 已经没了 */ }
      }
      walk(base)
      fs.rmSync(base, { recursive: true, force: true })
    }
  }
}

export const write = (file: string, data: string | Uint8Array): string => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, data)
  return file
}
export const mode = (p: string): number => fs.statSync(p).mode & 0o777
