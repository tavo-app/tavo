// 空间列表（叫什么、什么颜色、排第几、默认视图）。照 board.ts：全局一份、整表落盘、
// 项目只记着自己在哪个空间（projects.json 的 spaceId）。
import { guardedHandle } from '../ipcGuard'
import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { sanitizeSpaces, type Space } from '../../shared/spaces.ts'

const storeFile = (): string => path.join(app.getPath('userData'), 'spaces.json')

/** room:create 兜底校验团队空间数量上限要用的只读入口（渲染层绕不过 IPC 直接拿到最新落盘内容） */
export function loadSpaces(): Space[] {
  return load()
}

function load(): Space[] {
  try {
    return sanitizeSpaces(JSON.parse(fs.readFileSync(storeFile(), 'utf8')))
  } catch {
    // 文件不存在或损坏 → 一个默认空间（老用户升级的正常路径）
    return sanitizeSpaces(null)
  }
}

function save(list: Space[]): void {
  const file = storeFile()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  // 原子写：同目录写临时文件再 rename，写到一半断电 / 崩溃也不会留下半截 JSON（读到坏档会退回单默认空间）
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, spaces: list }, null, 2), 'utf8')
  fs.renameSync(tmp, file)
}

export function registerSpaceHandlers(): void {
  guardedHandle('spaces:list', () => load())
  /** 整表落盘（增删改序都走它）。sanitize 保证落盘的永远至少一个空间 */
  guardedHandle('spaces:save', (_e, list: unknown) => {
    const clean = sanitizeSpaces(list)
    save(clean)
    return clean
  })
  guardedHandle('spaces:newId', () => 'sp-' + crypto.randomUUID().slice(0, 8))
}
