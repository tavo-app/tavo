// 召回库（Mnemopi）放在哪：一律在应用数据目录 `<userData>/assistant-recall/` 下，绝不写进用户项目。
// 文件名 = 项目真实路径的 sha256 前 32 位：同一项目（含软链进来的）一份，不同项目各一份，目录名里不留项目路径。
// 零 electron，可单测；userData 由调用方给。
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export function recallDir(userData: string): string {
  return path.join(userData, 'assistant-recall')
}

/** 同步拼路径。`real` 默认原样返回 —— 主进程不许同步 realpath 项目根（网盘 / 慢盘会卡住整个主进程），
 *  要合并软链就先用 `resolveRecallDbPath` 异步解析，或自己传一个返回已解析值的函数。 */
export function recallDbPath(userData: string, projectRoot: string, real: (p: string) => string = (p) => p): string {
  const key = createHash('sha256').update(real(projectRoot)).digest('hex').slice(0, 32)
  return path.join(recallDir(userData), `${key}.sqlite`)
}

/** 主进程用的入口：`fs.promises.realpath` 解析项目根（失败按原路径），再拼库路径 */
export async function resolveRecallDbPath(userData: string, projectRoot: string): Promise<string> {
  const resolved = await fs.promises.realpath(projectRoot).catch(() => projectRoot)
  return recallDbPath(userData, projectRoot, () => resolved)
}

/** 用户是否打开过助理：助理目录下的 `memory/INDEX.md` 在不在（记忆库 init 时生成）。只读，不建任何东西。
 *  助理目录是家目录下的应用数据，不是项目根，一次 existsSync 可以接受。 */
export function assistantUsed(assistantRoot: string, exists: (p: string) => boolean = fs.existsSync): boolean {
  return exists(path.join(assistantRoot, 'memory', 'INDEX.md'))
}
