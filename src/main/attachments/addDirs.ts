// src/main/attachments/addDirs.ts
// Claude 的 --add-dir：由主进程在唯一的 spawn 点现算（session.ts 的 restartAndDeliverNow），
// 只放行**本对话（节点）自己的暂存子目录** <root>/<key>——不是整个暂存根：被 --add-dir 加入的目录里的 .claude/skills 会被 Claude 加载（实测 9），
// 放行整个根的话，一次注入就能污染所有对话；每个节点一个子目录把影响面缩到一个节点。
// key 是渲染层自报的，只当「目录名」用：白名单校验 + 必须落在暂存根里。目录 spawn 前同步建好（agentChat:start 是同步的，不能 await）。
// **每次 spawn 前清一遍 <key> 里的异物**：只许「时间戳-序号」目录、且里面只有普通文件；别的（.claude 之类）一律删。
// 这是 Windows 上的主要防线——那边目录的只读属性不生效，Claude 随时能往里建东西（macOS / Linux 上 0555 挡得住，这里是第二层）。
import fs from 'node:fs'
import path from 'node:path'
import { isSafeAttachKey } from '../../shared/attachments.ts'
import { ensureRoot, resolveInStaging } from './guard.ts'
import { SUB_RE } from './store.ts'

/** 同步版整棵删：先把真目录放开（不跟随符号链接），再 rm */
function rmTreeSync(p: string): void {
  const walk = (q: string): void => {
    let st: fs.Stats
    try {
      st = fs.lstatSync(q)
    } catch {
      return
    }
    if (!st.isDirectory() || st.isSymbolicLink()) return
    try {
      fs.chmodSync(q, 0o755)
    } catch {
      /* 放不开就让 rm 报错，由外层吞 */
    }
    for (const e of fs.readdirSync(q)) walk(path.join(q, e))
  }
  walk(p)
  fs.rmSync(p, { recursive: true, force: true })
}

/** 清掉 <key> 里不合规的条目，返回删了几个 */
export function sanitizeKeyDir(keyDir: string): number {
  const bad: string[] = []
  for (const e of fs.readdirSync(keyDir, { withFileTypes: true })) {
    if (!SUB_RE.test(e.name) || !e.isDirectory()) {
      bad.push(e.name)
      continue
    }
    for (const f of fs.readdirSync(path.join(keyDir, e.name), { withFileTypes: true })) {
      if (!f.isFile()) {
        bad.push(e.name)
        break
      }
    }
  }
  if (!bad.length) return 0
  fs.chmodSync(keyDir, 0o755)
  try {
    for (const n of bad) rmTreeSync(path.join(keyDir, n))
  } finally {
    try {
      fs.chmodSync(keyDir, 0o555)
    } catch {
      /* 收不回就留给下次 */
    }
  }
  return bad.length
}

/** `onError`：出错时回调一次（调用方写诊断日志）。**不能静默**——会话悄悄没有 --add-dir，默认权限的 Claude 就读不到暂存副本，用户只会看到「读不到文件」 */
export function addDirsFor(root: string, key: string | undefined, onError?: (err: unknown) => void): string[] {
  if (!isSafeAttachKey(key)) return []
  try {
    ensureRoot(root)
    const g = resolveInStaging(root, key)
    if (!g.ok) return []
    if (!fs.existsSync(g.path)) {
      fs.mkdirSync(g.path, { mode: 0o755 })
      fs.chmodSync(g.path, 0o555)
    } else {
      if (!fs.statSync(g.path).isDirectory()) return []
      sanitizeKeyDir(g.path)
    }
    return [g.path]
  } catch (e) {
    onError?.(e)
    return []
  }
}

/** 这个 key 现在的暂存目录（已存在、是真目录才返回，不创建）：writeStdin 的图片内联只认这个目录里的文件 */
export function keyDirFor(root: string, key: string | undefined): string | null {
  if (!isSafeAttachKey(key)) return null
  const g = resolveInStaging(root, key)
  if (!g.ok) return null
  try {
    return fs.lstatSync(g.path).isDirectory() ? g.path : null
  } catch {
    return null
  }
}
