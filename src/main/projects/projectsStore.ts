// projects.json（已登记的项目列表）的读写。不引 electron，node --test 直接拿真文件测（projectsStore.test.ts）；
// projects.ts 只接线，对外还是原来的 loadProjects / saveProjects。
//
// 全是为了一件事：**别拿一张空表把用户的项目列表盖掉**。
//  · 写一律原子（atomicFile.writeFileAtomic）：写到一半崩溃 / 断电，盘上要么是旧的一整份、要么是新的一整份。
//  · 读不懂（半截 / 不是数组）→ 先**复制**一份 `projects.json.bad-<毫秒>` 留底，再当空表；底留住了，之后照常保存（旧内容在副本里）。
//  · 读不到（没权限、被占着）或者底没留住 → 照样给空表，但**不往盘上写**：save 抛 unreadableMessage，直到某次 load 重新读通。
//    以前读失败也当空表，下一次保存就拿「空表 + 刚加的那个」把原文件整份盖掉；换成 rename 之后更要拦 ——
//    rename 根本不看目标文件能不能读，没读权限的那份照样换得掉。
//  · 同一份坏文件（大小、修改时间、inode 都没变）再 load：底已留住的直接空表，不再读、不再隔 60ms 重试、不再留底；
//    没留住 / 读不到的只试一次（不等），恢复了立刻放行。loadProjects 调得很勤（起终端、起对话、合并预检都调），
//    坏着的那段时间不能每次都把主进程卡一百多毫秒。连 stat 都失败（拿不到指纹）时按「上一次就是读不到」判：同样只试一次，
//    不然占用类错误（EACCES / EIO…）每次 load 都要退避约 0.9 秒、一路叠加。
import fs from 'node:fs'
import path from 'node:path'
import type { Project } from '../../shared/types'
import { keepBadCopy, readJsonFile, writeFileAtomic } from '../atomicFile.ts'

/** 和以前一样只认「是数组」、不逐条挑：多一条认不得的条目，不该让整张表进留底 */
const isProjectList = (v: unknown): v is Project[] => Array.isArray(v)

/** 文件此刻这一版的指纹；不存在 / stat 不了就是 null（那就老老实实读） */
function versionOf(file: string): string | null {
  try {
    const st = fs.statSync(file)
    return `${st.size}:${st.mtimeMs}:${st.ino}`
  } catch {
    return null
  }
}

export function createProjectsStore(o: {
  file: () => string
  unreadableMessage: () => string
  /** 测试用：替掉读失败时的同步等待（数等了几次）；不传就是 atomicFile 的默认 */
  sleep?: (ms: number) => void
}): {
  load(): Project[]
  snapshot(): Project[]
  save(list: Project[]): void
  /** 上一次 load 碰到的是「读得出但坏了、原文已复制留底」的那份（侧栏空状态据此说明；读不到的不算，那种由 save 抛错提示） */
  damaged(): boolean
} {
  /** 上一次 load 碰到的那份坏文件：哪一版、底留住没有 */
  let bad: { version: string; kept: boolean } | null = null
  /** 上一次 load 读不到、或坏了却没留住底：save 一律不写 */
  let blocked = false
  let looked = false
  /** 上一次 load 是「读不到」（占用 / 没权限）。stat 也失败时没有指纹可比（bad 记不下），就靠它：
   *  连着读不到时只试一次、不再退避 —— 否则每次 load 都同步卡约 0.9 秒，调得勤就叠起来（2026-11-28 发版前修复） */
  let lastUnreadable = false

  function load(): Project[] {
    looked = true
    const file = o.file()
    // 指纹先取、文件后读：读的过程中文件被换掉，下次只会对不上指纹（多读一次），不会把换上来的好文件错认成这份坏的
    const version = versionOf(file)
    const seen = version !== null && bad?.version === version ? bad : null
    if (seen?.kept) {
      blocked = false
      return []
    }
    const quick = seen !== null || (version === null && lastUnreadable)
    const r = readJsonFile(file, isProjectList, { ...(quick ? { tries: 1 } : {}), ...(o.sleep ? { sleep: o.sleep } : {}) })
    lastUnreadable = r.state === 'bad' && r.why === 'unreadable'
    if (r.state !== 'bad') {
      bad = null
      blocked = false
      return r.state === 'ok' ? r.value : []
    }
    const copy = r.text === null ? null : keepBadCopy(file)
    if (!quick) {
      if (copy) console.error(`[projects] projects.json 读不懂（${r.why}），已复制留底 ${copy}，先按空表`)
      else console.error(`[projects] projects.json ${r.why === 'unreadable' ? '读不到' : `读不懂（${r.why}）且没能留底`}，先按空表、不往盘上写`)
    }
    bad = version === null ? null : { version, kept: copy !== null }
    blocked = copy === null
    return []
  }

  function save(list: Project[]): void {
    if (!looked) load() // 没看过盘上那份就不盖它：读不到 / 坏了没留住底，照样不写
    if (blocked) throw new Error(o.unreadableMessage())
    const file = o.file()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    writeFileAtomic(file, JSON.stringify(list, null, 2))
    bad = null
  }

  // Diagnostics read the current bytes once. They neither create a bad copy nor change
  // the store's recovery state; the next normal load/save still owns those protections.
  function snapshot(): Project[] {
    const r = readJsonFile(o.file(), isProjectList, { tries: 1 })
    return r.state === 'ok' ? r.value : []
  }

  return { load, snapshot, save, damaged: () => bad?.kept === true }
}
