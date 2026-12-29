// 验收环境变量对「首启判定（prefs.ts classifyInstall）」的入口：正式包一个都不认。
// 语言判定（initialLang.ts）自己读环境变量，prefs.ts 的 firstLang 在正式包传空对象来关掉它。
// 以前 EAS_SMOKE=1 能让正式包把自己当验收实例、写下「全放开」的老默认；现在打包后恒假，
// 发版冒烟脚本（scripts/smoke.mjs）自己先播种 prefs.json。
import path from 'node:path'

/** 起步项目的验收覆盖目录（首启 C 期任务 8；设计稿 4.3 B3「隔离」；计划评审 B4）。
 *  打包 → null；EAS_VERIFY / EAS_SMOKE 实例：EAS_PROJECTS_DIR 是绝对路径就用它（相对路径不认），否则 `<tmpdir>/eas-verify-projects-<pid>`
 *  （userData 之外、临时目录根里面一层——任务 7 的拦目录对临时目录根拦根放子目录，userData 之内判 private，放那里会被自己拦下）；
 *  其余 null（= 建在真实家目录 ~/Eas-Term/projects/starter-project） */
export function projectsBase(
  env: Readonly<Record<string, string | undefined>>,
  packaged: boolean,
  tmpdir: string,
  pid: number
): string | null {
  if (!verifyFlags(env, packaged).instance) return null
  // 相对路径不认（会相对主进程的 cwd 落到哪儿说不准），退回缺省目录
  const dir = env.EAS_PROJECTS_DIR
  return dir && path.isAbsolute(dir) ? dir : path.join(tmpdir, `eas-verify-projects-${pid}`)
}

export function verifyFlags(
  env: Readonly<Record<string, string | undefined>>,
  packaged: boolean
): { instance: boolean; firstRun: boolean } {
  if (packaged) return { instance: false, firstRun: false }
  return {
    instance: env.EAS_VERIFY === '1' || env.EAS_SMOKE === '1',
    firstRun: env.EAS_VERIFY_FIRST_RUN === '1'
  }
}
