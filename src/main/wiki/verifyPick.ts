
export function verifyPickOverride(
  env: Record<string, string | undefined>,
  isPackaged: boolean,
  readFile: (p: string) => string
): string | null | undefined {
  if (env.EAS_VERIFY !== '1' || isPackaged) return undefined
  const file = env.EAS_VERIFY_PICK_FILE
  if (file) {
    let text = ''
    try { text = readFile(file) } catch { return null }
    const p = text.trim()
    return p ? p : null
  }
  const fixed = env.EAS_VERIFY_PICK_PATH
  return fixed ? fixed : undefined
}

/** 验收实例里 AI 补全不排资源队列（EAS_VERIFY_FILL_IMMEDIATE=1）：验收机器内存常年过 80% 时补全会一直「排队中」，
 *  测不到补全本身。只在 EAS_VERIFY=1 且未打包时生效；正式版恒为 false（照常经资源门排队）。 */
export function verifyFillImmediate(env: Record<string, string | undefined>, isPackaged: boolean): boolean {
  return env.EAS_VERIFY === '1' && !isPackaged && env.EAS_VERIFY_FILL_IMMEDIATE === '1'
}

/** 「用 Obsidian 打开」的验收替身（scripts/verify-wiki-bases.mjs）：验收机器上装着真 Obsidian，绝不能真的拉起它，也不能读写它的真实配置。
 *  只在 EAS_VERIFY=1 且未打包时生效（否则恒为 null）：
 *    EAS_VERIFY_OBSIDIAN_CONFIG=<路径>   覆盖 obsidian.json 的位置（一个临时文件）
 *    EAS_VERIFY_OBSIDIAN_STUB=installed|missing   覆盖「装没装」
 *    EAS_VERIFY_OBSIDIAN_LOG=<文件>      被拦下的 obsidian: 链接逐行追加到这里
 *  任何一个设了，obsidian: 链接就一律不真的打开（只记录）。 */
export interface VerifyObsidianSeam { configPath: string | null | undefined; installed: boolean | undefined; log: string | undefined }
export function verifyObsidianSeam(env: Record<string, string | undefined>, isPackaged: boolean): VerifyObsidianSeam | null {
  if (env.EAS_VERIFY !== '1' || isPackaged) return null
  const configPath = env.EAS_VERIFY_OBSIDIAN_CONFIG || undefined
  const stub = env.EAS_VERIFY_OBSIDIAN_STUB
  const installed = stub === 'installed' ? true : stub === 'missing' ? false : undefined
  if (configPath === undefined && installed === undefined) return null
  return { configPath, installed, log: env.EAS_VERIFY_OBSIDIAN_LOG || undefined }
}
