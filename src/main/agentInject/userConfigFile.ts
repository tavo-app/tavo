// 读写用户全局配置（~/.claude/settings.json 的 statusLine / hooks、~/.codex/hooks.json）的唯一入口。零 electron，node --test 直接测。
// 用的地方：statuslineRuntime.ts（状态栏转发器）、agentHook.ts（知识钩子）。
//
// 为什么收成一份（2026-11-30 第二轮发版前审查 S-5 / S-7）：
//  · 读：以前「解析失败 → 当成 {}」。用户手改时多了个逗号，这时在设置页打开状态栏 / 知识钩子，整份配置就被写成只剩我们这一项，
//    `permissions.deny`、`env` 全丢——拒绝规则悄悄没了。现在分清「不在 / 读懂了 / 读不懂」，读不懂的一律不写，由调用方告诉用户原因。
//    空文件（只有空白）按空对象算：里面没有东西可丢。
//  · 写：以前 copyFileSync 留底后 writeFileSync（先清空再写）。启动后约 6 秒的改名迁移正好可能撞上用户在别处起 Claude Code，
//    读到写了一半的 settings.json 就当成坏配置、这一次用户级的拒绝规则不生效。现在走 atomicFile.writeFileAtomic（同目录临时文件 → rename；
//    软链写到它指向的真实文件旁边，dotfiles 仓库里的链接原样留着），权限沿用原文件的（经 umask 只会更窄）。
//  · 留底：单槽 `.eas-backup` 照旧（隐私页「扩展能力」脚注写着它）；另外迁移给一个本轮的号 `snapshot`，**本轮第一次写之前**
//    复制一份 `<文件>.eas-backup-<号>`（COPYFILE_EXCL，第二次写撞上已有的就不再复制）——状态栏、钩子先后写同一个 settings.json 时，
//    单槽留底会变成「状态栏改过的版本」，迁移前的原件就没了。这种带号的同一个文件最多留 SNAPSHOT_KEEP 份，多了从号最小的删起；
//    只认 `<文件名>.eas-backup-<纯数字>`，别的文件的、用户自己起名的一概不碰。
import fs from 'node:fs'
import path from 'node:path'
import { readJsonFile, writeFileAtomic, type JsonRead } from '../atomicFile.ts'
import { tm } from '../../shared/i18n/current.ts'

export type ConfigObject = Record<string, unknown>
export const BACKUP_SUFFIX = '.eas-backup'
/** 每个配置文件最多留几份带号的迁移留底 */
export const SNAPSHOT_KEEP = 3

const isObject = (v: unknown): v is ConfigObject => !!v && typeof v === 'object' && !Array.isArray(v)

/** 读一份 JSON 对象配置。不抛：absent / ok / bad（parse = 不是合法 JSON，shape = 不是对象，unreadable = 读不了）。只有空白的文件按 {} 算 */
export function readUserConfig(file: string, o: { retryMs?: number } = {}): JsonRead<ConfigObject> {
  const r = readJsonFile(file, isObject, o)
  if (r.state === 'bad' && r.why === 'parse' && r.text !== null && r.text.replace(/^﻿/, '').trim() === '') return { state: 'ok', value: {} }
  return r
}

/** 原子写一份配置；原文件在就先留底（单槽 `.eas-backup`，给了 snapshot 再留一份本轮的带号副本）。写失败抛错、原文件不动 */
export function writeUserConfig(file: string, text: string, o: { snapshot?: string } = {}): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  let mode: number | undefined
  let st: fs.Stats | null = null
  try {
    st = fs.statSync(file) // 跟随软链：权限按真实文件算
  } catch {
    /* 不在：新建 */
  }
  if (st) {
    mode = st.mode & 0o777
    if (o.snapshot && /^\d+$/.test(o.snapshot)) keepSnapshot(file, o.snapshot)
    try {
      fs.copyFileSync(file, file + BACKUP_SUFFIX)
    } catch {
      /* 留底失败不阻断：原子写失败时原文件本来就还在 */
    }
  }
  writeFileAtomic(file, text, mode === undefined ? {} : { mode })
}

/** 本轮第一次写之前的那份：已经有同号的就是本轮早先留过的，保留它（那才是迁移前的原件） */
function keepSnapshot(file: string, stamp: string): void {
  try {
    fs.copyFileSync(file, `${file}${BACKUP_SUFFIX}-${stamp}`, fs.constants.COPYFILE_EXCL)
  } catch {
    return // EEXIST = 本轮已经留过；别的错 = 留不了，不阻断写入
  }
  const dir = path.dirname(file)
  const prefix = `${path.basename(file)}${BACKUP_SUFFIX}-`
  let names: string[] = []
  try {
    names = fs.readdirSync(dir)
  } catch {
    return
  }
  const mine = names
    .filter((n) => n.startsWith(prefix) && /^\d+$/.test(n.slice(prefix.length)))
    .sort((a, b) => Number(a.slice(prefix.length)) - Number(b.slice(prefix.length)))
  for (const old of mine.slice(0, -SNAPSHOT_KEEP)) {
    try {
      fs.unlinkSync(path.join(dir, old))
    } catch {
      /* 删不掉就多留一份 */
    }
  }
}

/** 读不懂时给用户看的一句话（走词典，中英）：不是合法 JSON / 读不了，并说明这次没改它。路径里的家目录写成 ~（全路径带用户名） */
export function describeConfigProblem(file: string, why: 'parse' | 'shape' | 'unreadable', home: string): string {
  const shown = home && (file === home || file.startsWith(home + path.sep)) ? '~' + file.slice(home.length) : file
  return tm(why === 'unreadable' ? 'settings.userConfig.unreadable' : 'settings.userConfig.badJson', { path: shown })
}

/** 读不懂（S-7）：调用方据此拒绝写入，message 已经是给用户看的那句话 */
export class UserConfigUnreadableError extends Error {
  readonly file: string
  readonly why: 'parse' | 'shape' | 'unreadable'
  constructor(file: string, why: 'parse' | 'shape' | 'unreadable', home: string) {
    super(describeConfigProblem(file, why, home))
    this.name = 'UserConfigUnreadableError'
    this.file = file
    this.why = why
  }
}
