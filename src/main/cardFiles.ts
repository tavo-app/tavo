// 征询卡上 `files` 的落地检查（看板待办 2026-11-19）：AI 说「请先看看这几个文件」，卡片上摆快速打开按钮。
// 零 electron，测试直接跑。形状校验在 shared/chatCard.ts 的 cardFiles（纯函数）；这里是**摆卡前**要问磁盘的那几件事：
//   ① 相对路径按这条对话的工作目录解析成绝对路径——预览通道（fs:readTextFile / readImageFile / easfile）只收绝对路径，
//      卡片也随历史落盘，存绝对路径之后换了工作目录、换了设备端都不会点歪；
//   ② 文件必须真在、必须是文件：AI 写错路径就把原因原文回给它、让它改了重调（同卡片其余字段的规矩：校验不过不静默丢弃）。
//      不能「悄悄丢掉那一项」：卡片正文往往写着「请先看看下面的图」，按钮没了用户只会以为界面坏了；
//   ③ 凭证 / 钥匙串 / 浏览器资料这类敏感位置的文件不给放：预览通道本来就会拒读（fsReadGuard.sensitiveFileLocation，按 realpath 判，软链也算），
//      这里提前拒，免得摆出一个点了必败的按钮。判据与内容读取通道是同一个函数，不另立一套。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CardFile, Checked } from '../shared/chatCard.ts'
import { applicationHome } from './appHome.ts'
import { sensitiveFileLocation } from './fileAccess/fsReadGuard.ts'

export interface CardFilesDeps {
  realpath?: (p: string) => string
  stat?: (p: string) => { isFile(): boolean; isDirectory(): boolean }
  homes?: () => string[]
  platform?: NodeJS.Platform
}

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })

/** 成功时每一项都是**规整后的绝对路径**（不是 realpath：给用户看的路径别突然变成软链的另一头），并去掉解析后重复的 */
export function resolveCardFiles(files: readonly CardFile[], cwd: string | undefined, deps: CardFilesDeps = {}): Checked<CardFile[]> {
  const realpath = deps.realpath ?? ((p: string) => fs.realpathSync(p))
  const stat = deps.stat ?? ((p: string) => fs.statSync(p))
  const homes = deps.homes ?? ((): string[] => [os.homedir(), applicationHome()])
  const platform = deps.platform ?? process.platform
  const out: CardFile[] = []
  const seen = new Set<string>()
  for (const [i, f] of files.entries()) {
    const what = `files[${i}]`
    let p = f.path
    if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) p = path.join(os.homedir(), p.slice(1))
    let abs: string
    if (path.isAbsolute(p)) abs = path.resolve(p)
    else if (cwd) abs = path.resolve(cwd, p)
    else return fail(`${what}（${f.path}）是相对路径，但这条对话的工作目录未知，请改用绝对路径`)
    let real: string
    try { real = realpath(abs) } catch { return fail(`${what} 不存在：${abs}（相对路径是按这条对话的工作目录 ${cwd ?? '（未知）'} 算的，请核对路径，或直接用绝对路径）`) }
    let st: ReturnType<NonNullable<CardFilesDeps['stat']>>
    try { st = stat(real) } catch { return fail(`${what} 读不到：${abs}`) }
    if (st.isDirectory()) return fail(`${what} 是文件夹不是文件：${abs}（只能放文件；要让用户看一批文件就列出具体的几个）`)
    if (!st.isFile()) return fail(`${what} 不是普通文件：${abs}`)
    if (sensitiveFileLocation(real, homes(), platform)) return fail(`${what} 在凭证 / 私密位置，不能放进卡片：${abs}`)
    if (seen.has(abs)) continue
    seen.add(abs)
    out.push({ path: abs, ...(f.label ? { label: f.label } : {}) })
  }
  return { ok: true, value: out }
}
