// 产品在用户家目录下的那个文件夹：个人助理（assistant/）、定时任务（schedules/）、起步项目（projects/starter-project）都在它下面。
//
// 2026-11-30 改名 TAVO：**老用户已经有 ~/Eas-Term 就一直用它**，新装的用户才用 ~/TAVO。
// 不搬家的原因：Claude Code 按工作目录归档对话历史，目录一搬，助理和定时任务以前的对话就接不上了；
// 用户自己也可能在别处写死了这个路径。两个名字都要被当成「产品自己的目录」（登记项目时拦、本地页白名单）。
//
// 2026-11-30 数据兼容「下一版 1」：**两个都在时不再一律用旧名**。新用户的东西在 ~/TAVO，退回 0.4.149（它只认 ~/Eas-Term，用到助理 / 定时任务就建出来）
// 再升回来，以前从此一直用 ~/Eas-Term，~/TAVO 里的助理记忆和定时任务没人读了（数据没删，只是看不到）。现在：
//   · 只有一个在：就用它，并把选择记进 userData/product-home.json（按家目录记；0.4.149 不认识这个文件，降级不会动它）；
//   · 两个都在：按记下的；没记过（0.7.0 时降级过的人）就看哪个里有真东西——~/TAVO 有（助理用过 = memory/INDEX.md，或有定时任务文件夹）
//     而 ~/Eas-Term 明确没有才用 ~/TAVO，其余（两个都有、判不准，比如 ~/Eas-Term 链到没挂上的外接盘）一律老规矩用 ~/Eas-Term——不替老用户搬家；
//   · 都不在：~/TAVO（新用户），不记（还没有要保护的东西）。
// 取舍：降级期间 0.4.149 写进 ~/Eas-Term 的助理 / 定时任务，升回来以后不显示（文件原样留在 ~/Eas-Term，不删、不合并）——两边都有东西时
// 只能选一边，选的是新用户一开始就在用、通常也更久的 ~/TAVO。记录写不进去不影响判定，只是下次照目录现判。
//
// 零 electron：调用方传家目录（os.homedir() / applicationHome()），可单测；记录文件的位置由 index.ts 启动时 configureProductHomePin 注入。
import fs from 'node:fs'
import path from 'node:path'
import { writeFileAtomic } from './atomicFile.ts'

export const LEGACY_HOME_DIR = 'Eas-Term'
export const CURRENT_HOME_DIR = 'TAVO'
/** 两个名字都算产品自己的目录 */
export const PRODUCT_HOME_DIR_NAMES = [LEGACY_HOME_DIR, CURRENT_HOME_DIR] as const

/** 不跟随链接的「在不在」：~/Eas-Term 是一个指向没挂上的外接盘的链接时也算「在」。
 *  用会跟随链接的 existsSync 的话，链接一失效就切到 ~/TAVO：助理被判成「没用过」，各项目里没进 git 的旧召回库
 *  （.eas/assistant-memory.sqlite）会被当成可删的清掉——改名之前同样情况会判成「拿不准」、原样留着（2026-11-30 第二轮审查） */
export function pathPresent(p: string): boolean {
  try {
    fs.lstatSync(p)
    return true
  } catch {
    return false
  }
}

/** 记下的选择：按家目录记（隔离实例换了家目录就不认）。读不出来 / 不认识就是 null */
export interface ProductHomePin {
  read(home: string): string | null
  write(home: string, name: string): void
}

/** 产品目录里有没有用户的真东西：助理用过（`assistant/memory/INDEX.md`，记忆库 init 时生成）或 `schedules/` 里有任务文件夹（不以 . 开头的子目录）。
 *  只有 0.4.149 建出来的空架子（schedules/ 与两份约定说明、空的 assistant/）算 no；目录不在算 no；读不了 / 悬空链接算 unknown */
export function productDirHasData(dir: string): 'yes' | 'no' | 'unknown' {
  try {
    fs.lstatSync(path.join(dir, 'assistant', 'memory', 'INDEX.md'))
    return 'yes'
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR') return 'unknown'
  }
  try {
    const st = fs.statSync(dir) // 跟随链接：链到没挂上的盘 → ENOENT，但链接本身在 → 下面判成 unknown
    if (!st.isDirectory()) return 'unknown'
  } catch {
    return pathPresent(dir) ? 'unknown' : 'no'
  }
  try {
    const entries = fs.readdirSync(path.join(dir, 'schedules'), { withFileTypes: true })
    return entries.some((d) => d.isDirectory() && !d.name.startsWith('.')) ? 'yes' : 'no'
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'no' : 'unknown'
  }
}

/** 记录文件 `<userData>/product-home.json`：`{ home, dir }`。原子写；读过 / 写过的按家目录缓存在内存里（只有本进程写它） */
export function createProductHomePin(file: () => string): ProductHomePin {
  const cache = new Map<string, string | null>()
  return {
    read(home) {
      if (cache.has(home)) return cache.get(home) ?? null
      let v: string | null = null
      try {
        const j = JSON.parse(fs.readFileSync(file(), 'utf8')) as { home?: unknown; dir?: unknown }
        if (j && j.home === home && typeof j.dir === 'string' && (PRODUCT_HOME_DIR_NAMES as readonly string[]).includes(j.dir)) v = j.dir
      } catch {
        /* 没记过 / 坏了：当没记过 */
      }
      cache.set(home, v)
      return v
    },
    write(home, name) {
      const f = file()
      fs.mkdirSync(path.dirname(f), { recursive: true })
      writeFileAtomic(f, JSON.stringify({ home, dir: name }))
      cache.set(home, name)
    }
  }
}

let configuredPin: ProductHomePin | null = null
/** index.ts 启动时注入一次（文件位置用函数给，用到时才取 userData）。不注入（单测、纯函数调用）就不记，只按目录现判 */
export function configureProductHomePin(pin: ProductHomePin | null): void {
  configuredPin = pin
}

/** 家目录下用哪个名字（规则见文件头）。`exists` 是不跟随链接的「在不在」（失效的链接也算在）；判断出错按新用户算 */
export function productHomeDirName(
  home: string,
  exists: (p: string) => boolean = pathPresent,
  o: { pin?: ProductHomePin | null; hasData?: (dir: string) => 'yes' | 'no' | 'unknown' } = {}
): string {
  let legacy: boolean
  let current: boolean
  try {
    legacy = exists(path.join(home, LEGACY_HOME_DIR))
    current = legacy ? exists(path.join(home, CURRENT_HOME_DIR)) : false
  } catch {
    return CURRENT_HOME_DIR // 读不出来：按新用户算
  }
  if (!legacy) {
    // 只有 ~/TAVO（记下来，防以后降级建出 ~/Eas-Term 后被切走），或者两个都没有（新用户，不记）
    rememberIfPresent(home, CURRENT_HOME_DIR, exists, o.pin)
    return CURRENT_HOME_DIR
  }
  if (!current) {
    rememberIfPresent(home, LEGACY_HOME_DIR, () => true, o.pin)
    return LEGACY_HOME_DIR
  }
  const pin = o.pin === undefined ? configuredPin : o.pin
  let pinned: string | null = null
  try {
    pinned = pin?.read(home) ?? null
  } catch {
    pinned = null
  }
  if (pinned) return pinned
  const hasData = o.hasData ?? productDirHasData
  const name = hasData(path.join(home, CURRENT_HOME_DIR)) === 'yes' && hasData(path.join(home, LEGACY_HOME_DIR)) === 'no' ? CURRENT_HOME_DIR : LEGACY_HOME_DIR
  remember(home, name, pin)
  return name
}

function rememberIfPresent(home: string, name: string, exists: (p: string) => boolean, pin: ProductHomePin | null | undefined): void {
  const p = pin === undefined ? configuredPin : pin
  if (!p) return
  try {
    if (!exists(path.join(home, name))) return
  } catch {
    return
  }
  remember(home, name, p)
}

function remember(home: string, name: string, pin: ProductHomePin | null | undefined): void {
  if (!pin) return
  try {
    if (pin.read(home) !== name) pin.write(home, name)
  } catch {
    /* 记不下来：下次照目录现判 */
  }
}

/** 家目录下那个文件夹的完整路径（不创建它） */
export function productHomeDir(home: string, exists?: (p: string) => boolean): string {
  return path.join(home, productHomeDirName(home, exists))
}
