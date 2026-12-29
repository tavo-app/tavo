// 写画布存档之前：盘上那份读坏了（不是 JSON 对象）或者 frames 不是数组 → 先原样留一份（首启 C 期任务 11，任务 10 复核 m2）。
// 零 electron，单测直接跑（canvasCorruptKeep.test.ts）。
//
// 为什么要它：canvas.ts 的 shouldBackup 按「盘上有几个 Frame」判缩水，坏档读出来算 0 → 不备份 → 下一次存盘直接把它覆盖掉，
// 而坏档里往往还有能手工救回来的布局（半截写入、被别的程序改坏）。这是主线原有风险，首启落地之后顺手堵上。
//   · 第一份叫 canvas.json.bak；已经有 .bak 就不覆盖，用 canvas.json.bak.<毫秒>（同毫秒再撞就加 -1、-2…）。
//     名字里没有 `.bak-`，不会被 canvasBackup.prunable 的「只留最近 5 份」顺手删掉（坏档少见，留着不碍事）。
//   · **同一份坏档每个进程只留一次**（任务 11 复核 m1）：按盘上文件的「路径 + 大小 + mtime」记住已留过。
//     否则写盘一直失败时（坏档一直在盘上），每次存盘都会多一份 .bak.<毫秒>。盘上换成另一份坏档（大小或 mtime 变了）才再留。
//   · 读不出来是因为 EACCES / EPERM（任务 11 复核 m2）→ 回 null 放行写入：我们读不到它，也就拷不出它、没有可保护的内容；
//     不放行的话每次都拷失败 → 永远只写 .emergency、正经存档再也写不进去。（只读接口 canvas:state 仍把它判成 corrupt，首启照样不落地。）
//     注意（2026-12-06 起 canvas.ts 改原子写）：rename 换上的是一个新文件，只要目录可写就能盖掉一个「读不出」的原件，
//     原来那份不会留底。以前直接 writeFileSync，读不了的文件通常也写不进、会落到 .emergency、原件还在。
//     userData 在 Mac / Windows 上不跟 sudo 下的 HOME 走，实际几乎碰不到；要收紧就在这里对 EACCES / EPERM 也改成不放行。
//   · 别的原因拷贝失败就抛：调用方（writeScene）落进外层 catch，**不覆盖原文件**，这次的画布写进 canvas.json.emergency。
//   · 文件不存在、或者是正常的存档 → 什么都不做，回 null。
//   · 存盘走 prepareSceneWrite：canvas.json 只读一次、只解析一次，「要不要留一份」与缩水备份要的「盘上几个 Frame」共用（发版前修复 T3 / D6）。

type KeepFs = {
  readFileSync: (p: string, enc: 'utf8') => string
  existsSync: (p: string) => boolean
  statSync: (p: string) => { size: number; mtimeMs: number }
  copyFileSync: (from: string, to: string) => void
}

/** 本进程已经留过的坏档（路径 + 大小 + mtime） */
const keptThisRun = new Set<string>()

/** 盘上那份读一次、解析一次的结果（发版前修复 T3 / D6）：存盘时「要不要先留一份」与「盘上几个 Frame」共用，
 *  以前两边各读各解析一遍，画布几 MB 时每次存盘的主进程开销翻倍。
 *  `code`：读不出来时的错误码；`parsed`：解析成没有（没读出来也是 false） */
type SceneOnDisk = { text: string; parsed: true; value: unknown } | { text: string; parsed: false } | { text: null; code: string }

function readSceneOnDisk(file: string, fs: Pick<KeepFs, 'readFileSync'>): SceneOnDisk {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (e) {
    return { text: null, code: String((e as NodeJS.ErrnoException)?.code ?? '') }
  }
  try {
    return { text, parsed: true, value: JSON.parse(text) as unknown }
  } catch {
    return { text, parsed: false }
  }
}

function healthy(disk: SceneOnDisk): boolean {
  if (disk.text === null || !disk.parsed) return false
  const j = disk.value
  return j !== null && typeof j === 'object' && !Array.isArray(j) && Array.isArray((j as { frames?: unknown }).frames)
}

/** 盘上那份有几个 Frame（canvas.ts 的缩水备份判据）。读不到 / 坏了 / frames 不是数组一律当 0 —— 那时也没什么可按缩水备份的 */
function framesOf(disk: SceneOnDisk): number {
  if (disk.text === null || !disk.parsed) return 0
  const j = disk.value as { frames?: unknown } | null
  return j !== null && typeof j === 'object' && Array.isArray(j.frames) ? j.frames.length : 0
}

/** 存盘前一步：只读一次 canvas.json，先按需留一份（同 keepUnreadableScene，拷不成照样抛），再回盘上的 Frame 数 */
export function prepareSceneWrite(file: string, fs: KeepFs, now: number, seen: Set<string> = keptThisRun): { kept: string | null; framesOnDisk: number } {
  const disk = readSceneOnDisk(file, fs)
  const kept = keepFromDisk(file, fs, now, seen, disk)
  return { kept, framesOnDisk: framesOf(disk) }
}

function identity(file: string, fs: KeepFs): string | null {
  try {
    const st = fs.statSync(file)
    return `${file}\0${st.size}\0${st.mtimeMs}`
  } catch {
    return null
  }
}

/** 需要留就拷一份并回拷到哪；不需要（或本进程已留过同一份）回 null；拷不成抛错 */
export function keepUnreadableScene(file: string, fs: KeepFs, now: number, seen: Set<string> = keptThisRun): string | null {
  return keepFromDisk(file, fs, now, seen, readSceneOnDisk(file, fs))
}

function keepFromDisk(file: string, fs: KeepFs, now: number, seen: Set<string>, disk: SceneOnDisk): string | null {
  if (disk.text === null) {
    if (disk.code === 'ENOENT' || disk.code === 'EACCES' || disk.code === 'EPERM') return null
    // 其余（EISDIR 等）照旧当坏档：下面拷贝会失败并抛出，不覆盖
  }
  if (healthy(disk)) return null
  const id = identity(file, fs)
  if (id && seen.has(id)) return null
  let dest = `${file}.bak`
  if (fs.existsSync(dest)) {
    dest = `${file}.bak.${now}`
    for (let i = 1; fs.existsSync(dest); i++) dest = `${file}.bak.${now}-${i}`
  }
  fs.copyFileSync(file, dest)
  if (id) seen.add(id)
  return dest
}
