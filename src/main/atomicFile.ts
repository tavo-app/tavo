// 主进程自家小 JSON 文件（userData 下的 projects.json 之类）的三件事：原子写、读（说得出是怎么坏的）、坏文件复制一份留底。
// 不引 electron，node --test 直接测（atomicFile.test.ts）。
//
// 为什么收成一份：以前各写各的 —— projects.json 直接 writeFileSync，写到一半崩溃 / 断电就剩半截，读不懂又当成空表，
// 下一次保存就拿空表把它整份盖掉；prefs.json 写坏一半，重启后被当成「没设置过」。
// 谁在用：projectsStore.ts（projects.json）、prefs.ts（prefs.json，坏了按收紧重建，见 03b「首启选择」）、
// userConfigFile.ts（用户全局配置 ~/.claude/settings.json 等，读不懂不写）、productHome.ts（product-home.json）。
//
//  · writeFileAtomic：同目录临时文件（'wx'，默认 0o600）→ fsync → rename。目标是软链就写到它指向的真实文件旁边再换，
//    链接本身原样留着。rename 撞上 EPERM / EBUSY（Windows 上杀毒、同步盘、索引服务正开着目标文件）等 20 / 60 / 120ms 再试。
//    失败就抛，临时文件一定删掉；**不替调用方建父目录**。
//  · readJsonFile：不抛，回四种结果之一。半截（解析不了）隔 retryMs 再试、共 3 次 —— 别的进程可能正写到一半；
//    「读不出来、但过会儿可能就好」（EBUSY / EPERM / EACCES / EIO）递增退避 60 → 120 → 240 → 480ms（约 1 秒）—— 杀毒、同步盘正占着。
//    形状不对不重试：再读也是那一份。给了 tries 就是总读数上限（tries: 1 = 只读一次）。
//  · keepBadCopy：**复制**、不改名 —— 正式文件从头到尾都在，复制失败也不会出现「原件挪走了、新的又没写成」的空档。
//    和最新一份留底一模一样就不再复制；同一个文件最多留 3 份 `.bad-<毫秒>`，多了从最旧的删起。
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export type JsonRead<T> = { state: 'absent' } | { state: 'ok'; value: T } | { state: 'bad'; why: 'parse' | 'shape' | 'unreadable'; text: string | null }

/** 同步等 ms 毫秒（这些都是同步接口，只在重试之间用；单次最多 480ms、一次读最多累计约 0.9 秒，只在文件被占着时）。同 assistant/gitRepo.ts。
 *  NaN 在 Atomics.wait 里等于「永远等」：不是正数就不等，免得一个算错的 retryMs 把主进程冻死 */
const sleepSync = (ms: number): void => {
  if (!(ms > 0)) return
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}
const codeOf = (e: unknown): string => String((e as NodeJS.ErrnoException | null)?.code ?? '')

/** 读不出来、但过一会儿可能就好了：值得等一下再读 */
const READ_RETRY = new Set(['EBUSY', 'EPERM', 'EACCES', 'EIO'])
/** rename 撞上这些就等一等再换 */
const RENAME_RETRY = new Set(['EPERM', 'EBUSY'])
const RENAME_WAITS_MS = [20, 60, 120]
/** 每个文件最多留几份 `.bad-*` */
const KEEP_BAD = 3

/** 半截（解析不了）最多读几次：别的进程多半正写到一半，等一拍就好；一直半截就是真坏了 */
const PARSE_TRIES = 3
/** 被占用（READ_RETRY）最多再等几次：第 k 次等 retryMs × 2^k（默认 60 → 120 → 240 → 480ms，合计约 0.9 秒）。
 *  以前和半截一样只等 2 × 60ms，Windows 上杀毒 / 同步软件占着 prefs.json 稍久一点就被判成「偏好坏了」、首启页又弹（发版前修复 T3 / D5）。
 *  只有文件真被占着才会等这么久；正常启动一次就读成，不多等 */
const BUSY_RETRIES = 4

/** 半截隔 retryMs（默认 60ms）再试、共 3 次；读不出来（EBUSY / EPERM / EACCES / EIO）递增退避、最多再试 4 次（约 1 秒）；
 *  别的读错不重试。给了 `tries` = 总共最多读几次（`tries: 1` = 只读一次，被占着也不等）。`sleep` 只给单测注入假时钟 */
export function readJsonFile<T>(
  file: string,
  ok: (v: unknown) => v is T,
  o: { retryMs?: number; tries?: number; read?: (f: string) => string; sleep?: (ms: number) => void } = {}
): JsonRead<T> {
  const read = o.read ?? ((f: string): string => fs.readFileSync(f, 'utf8'))
  const sleep = o.sleep ?? sleepSync
  const base = o.retryMs ?? 60
  const cap = o.tries === undefined ? Infinity : Math.max(1, o.tries)
  let parseFails = 0
  let busyFails = 0
  for (let reads = 1; ; reads++) {
    let text: string
    try {
      text = read(file)
    } catch (e) {
      if (codeOf(e) === 'ENOENT') return { state: 'absent' } // 不在就是不在，等也没用
      const last: JsonRead<T> = { state: 'bad', why: 'unreadable', text: null }
      if (!READ_RETRY.has(codeOf(e)) || busyFails >= BUSY_RETRIES || reads >= cap) return last
      sleep(base * 2 ** busyFails++)
      continue
    }
    let value: unknown
    try {
      value = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) // 记事本之类存出来开头会带 BOM
    } catch {
      if (++parseFails >= PARSE_TRIES || reads >= cap) return { state: 'bad', why: 'parse', text }
      sleep(base)
      continue
    }
    return ok(value) ? { state: 'ok', value } : { state: 'bad', why: 'shape', text }
  }
}

/** 同目录临时文件（'wx'）→ fsync → rename；目标是软链就写到它指向的真实文件旁边再换；rename 遇 EPERM / EBUSY 重试 3 次（20 / 60 / 120ms）；失败抛错且不留临时文件。默认 0o600 */
export function writeFileAtomic(file: string, text: string, o: { mode?: number; rename?: (from: string, to: string) => void } = {}): void {
  const target = realTarget(file)
  const rename = o.rename ?? fs.renameSync
  const temp = `${target}.tmp-${crypto.randomUUID()}`
  let fd: number | undefined
  try {
    fd = fs.openSync(temp, 'wx', o.mode ?? 0o600)
    fs.writeFileSync(fd, text, 'utf8')
    fs.fsyncSync(fd)
    fs.closeSync(fd)
    fd = undefined
    for (let attempt = 0; ; attempt++) {
      try {
        rename(temp, target)
        return
      } catch (e) {
        if (attempt >= RENAME_WAITS_MS.length || !RENAME_RETRY.has(codeOf(e))) throw e
        sleepSync(RENAME_WAITS_MS[attempt])
      }
    }
  } catch (e) {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd)
      } catch {
        /* 关不上也照样往下删 */
      }
    }
    try {
      fs.unlinkSync(temp)
    } catch {
      /* 根本没建出来 */
    }
    throw e
  }
}

/** 真正要换掉的那个文件：不是软链就是它自己；是软链就是链最终指向的文件 —— 链悬空时，就是链最后一环要建的那个 */
function realTarget(file: string): string {
  try {
    return fs.realpathSync(file)
  } catch (e) {
    if (codeOf(e) !== 'ENOENT') throw e
  }
  // 不存在，或是悬空的软链：一环一环往下找，第一个不是软链的路径（多半还不存在）就是要写的地方
  let at = file
  for (let hop = 0; hop < 32; hop++) {
    let next: string
    try {
      next = fs.readlinkSync(at)
    } catch {
      return at
    }
    at = path.resolve(path.dirname(at), next)
  }
  throw Object.assign(new Error(`ELOOP: too many symbolic links, '${file}'`), { code: 'ELOOP' })
}

/** **复制**一份 `<file>.bad-<毫秒>`（COPYFILE_EXCL），最多留 3 份，最新一份内容相同就不再复制（返回那一份）。不改名——正式文件从头到尾不缺席。复制不了返回 null */
export function keepBadCopy(file: string, o: { now?: number; copy?: (from: string, to: string) => void } = {}): string | null {
  const copy = o.copy ?? ((from: string, to: string): void => fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL))
  const newest = badCopiesOf(file).at(-1)
  if (newest && sameBytes(newest.path, file)) return newest.path
  // 号一定比已有的都大：新的这份永远是「最新」，删旧的轮不到它（时钟往回拨也一样）；同一毫秒已有一份就往后挪
  let n = Math.max(o.now ?? Date.now(), (newest?.n ?? -1) + 1)
  for (let tries = 0; tries < 100; tries++, n++) {
    const to = path.join(path.dirname(file), `${path.basename(file)}.bad-${n}`)
    try {
      copy(file, to)
    } catch (e) {
      if (codeOf(e) === 'EEXIST') continue // 别处刚好留了同号的一份：号再往后挪
      return null
    }
    for (const old of badCopiesOf(file).slice(0, -KEEP_BAD)) {
      try {
        fs.unlinkSync(old.path)
      } catch {
        /* 删不掉就多留一份，不影响这一次 */
      }
    }
    return to
  }
  return null
}

/** 这个文件已有的留底（只认 `<文件名>.bad-<数字>`，别的文件的不算），按号从旧到新 */
function badCopiesOf(file: string): { n: number; path: string }[] {
  const dir = path.dirname(file)
  const prefix = `${path.basename(file)}.bad-`
  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch {
    return []
  }
  return names
    .filter((name) => name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length)))
    .map((name) => ({ n: Number(name.slice(prefix.length)), path: path.join(dir, name) }))
    .sort((a, b) => a.n - b.n)
}

function sameBytes(a: string, b: string): boolean {
  try {
    return fs.readFileSync(a).equals(fs.readFileSync(b))
  } catch {
    return false
  }
}
