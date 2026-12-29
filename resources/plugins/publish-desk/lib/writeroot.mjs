// 用户授权的读写文件夹（plugin.json 的 config.fields：「导出文件夹」export、「素材文件夹」assets，都是 read-write）：备份、归档、素材库共用的守卡。
// 只认绝对路径 + read-write 授权 + 不是软链接 + 是目录；用的时候（每次）核对它还是授权时的那个目录（dev / ino / 真实路径没变）。
import fs from 'node:fs'
import path from 'node:path'

export const NOT_CONFIGURED = '没有设置导出文件夹：请在「插件」抽屉里打开自媒体助手的设置，选择一个导出文件夹（需要读写授权）。'
export const ASSETS_NOT_CONFIGURED = '还没选素材文件夹：请用户到插件设置里选一个（需要读写授权），素材库才能放东西。'
const fail = (msg) => { throw new Error(msg) }
const LABELS = { export: { notConfigured: NOT_CONFIGURED, gone: '导出文件夹已不可用，请重新选择。', changed: '导出文件夹已变化（被替换或移动），请重新选择。' }, assets: { notConfigured: ASSETS_NOT_CONFIGURED, gone: '素材文件夹已不可用，请用户重新选择。', changed: '素材文件夹已变化（被替换或移动），请用户重新选择。' } }

/** field：config 里的字段名，默认 'export'（现有调用不变）；'assets' 是素材文件夹 */
export function openWriteRoot(config, field = 'export') {
  const L = LABELS[field] ?? LABELS.export
  const raw = config && typeof config === 'object' ? config[field] : undefined
  let root = null, initial = null
  try {
    if (raw && typeof raw.path === 'string' && path.isAbsolute(raw.path) && raw.access === 'read-write' && !fs.lstatSync(raw.path).isSymbolicLink()) {
      root = fs.realpathSync(raw.path)
      initial = fs.statSync(root)
      if (!initial.isDirectory()) root = null
    }
  } catch { root = null }
  return {
    configured: !!root,
    /** 授权文件夹的真实路径（没授权就抛） */
    guard() {
      if (!root) fail(L.notConfigured)
      let st
      try { st = fs.statSync(root) } catch { fail(L.gone) }
      if (!st.isDirectory() || st.dev !== initial.dev || st.ino !== initial.ino || fs.realpathSync(root) !== root) fail(L.changed)
      return root
    }
  }
}
