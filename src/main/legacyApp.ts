// 改名后电脑上还留着的旧 Eas-Term.app（2026-11-30 改名 TAVO）。纯逻辑，零 electron，可单测；弹框与移废纸篓在 legacyAppRuntime.ts。
//
// 为什么要提示：更新器只负责打开 dmg，用户把 TAVO.app 拖进「应用程序」后，旧的 Eas-Term.app 还在。
// 两者内部名字相同（共用数据目录与单实例锁），不会同时跑起来；但 Dock 上旧图标点开时如果 TAVO 没在跑，
// 跑的就是旧版本的代码、读的是新版本的数据。所以首次以 TAVO 启动时问一次要不要把旧包移到废纸篓。
//
// 只认真的旧包：路径是候选位置之一、不是当前正在跑的这个包、Info.plist 的应用 ID 是我们的（com.biily.easterm）。
// 任何一步读不出来就当没有 —— 宁可不问，也别把不相干的东西扔进废纸篓。
import path from 'node:path'

export const LEGACY_APP_BUNDLE = 'Eas-Term.app'
export const APP_BUNDLE_ID = 'com.biily.easterm'

/** 旧包可能在的位置：系统「应用程序」与用户自己的 ~/Applications */
export function legacyAppCandidates(home: string): string[] {
  return [path.join('/Applications', LEGACY_APP_BUNDLE), path.join(home, 'Applications', LEGACY_APP_BUNDLE)]
}

/** 旧包里随包插件可能待过的目录（插件设置沿用用）：插件设置的存储键里带着插件根目录的绝对路径，
 *  包从 Eas-Term.app 改名成 TAVO.app 后目录变了，不把旧包的位置算进候选，0.4.149 存的设置就认不出来、还会被记成「已判过」 */
export function legacyBundledPluginRoots(home: string, pluginName: string): string[] {
  return legacyAppCandidates(home).map((b) => path.join(b, 'Contents', 'Resources', 'plugins', pluginName))
}

/** 从 XML 形式的 Info.plist 里取 CFBundleIdentifier；不是 XML / 没有这个键返回 null */
export function bundleIdOf(plistXml: string): string | null {
  const m = /<key>\s*CFBundleIdentifier\s*<\/key>\s*<string>([^<]*)<\/string>/.exec(plistXml)
  return m ? m[1].trim() : null
}

/** 可执行文件路径（process.execPath）→ 所在的 .app 包；不在 .app 里返回 null */
export function bundleOfExec(execPath: string): string | null {
  const i = execPath.indexOf('.app/Contents/')
  return i < 0 ? null : execPath.slice(0, i + 4)
}

export interface FindDeps {
  candidates: string[]
  /** 当前在跑的包（bundleOfExec(process.execPath)） */
  currentBundle: string | null
  realpath: (p: string) => string
  /** 读 <包>/Contents/Info.plist 的文本；不存在 / 读不出来就抛 */
  readPlist: (bundle: string) => string
}

/** 找第一个真的旧包；没有返回 null */
export function findLegacyApp(d: FindDeps): string | null {
  let current: string | null = null
  try {
    current = d.currentBundle ? d.realpath(d.currentBundle) : null
  } catch {
    current = d.currentBundle
  }
  for (const c of d.candidates) {
    try {
      const real = d.realpath(c)
      if (current && real === current) continue
      if (bundleIdOf(d.readPlist(c)) !== APP_BUNDLE_ID) continue
      return c
    } catch {
      /* 不存在 / 读不出来：下一个 */
    }
  }
  return null
}

export interface PromptState {
  dismissedAt?: number
}

export function parsePromptState(raw: string | null): PromptState {
  if (!raw) return {}
  try {
    const v = JSON.parse(raw) as unknown
    if (v && typeof v === 'object' && typeof (v as PromptState).dismissedAt === 'number') return { dismissedAt: (v as PromptState).dismissedAt }
  } catch {
    /* 坏了按没问过算 */
  }
  return {}
}

export function shouldPrompt(state: PromptState): boolean {
  return typeof state.dismissedAt !== 'number'
}

/** 当前包是不是装在「应用程序」里（/Applications 或 ~/Applications 的下一层）。
 *  只有装好了才去改用户的全局配置（状态栏 / 钩子路径）：从 dmg 里直接双击、在下载文件夹或临时目录里跑的包，
 *  把全局配置指过去，包一挪走 / 卷一推出，用户在所有终端里的状态栏和钩子就坏了。 */
export function isInstalledBundle(bundle: string | null, home: string): boolean {
  if (!bundle || !bundle.endsWith('.app')) return false
  const parent = path.dirname(bundle)
  return parent === '/Applications' || parent === path.join(home, 'Applications')
}

/** 改名后首启的两件事（改全局配置里的路径、问要不要把旧包移废纸篓）要不要做：正式包、并且已经装进「应用程序」。
 *  旧包提示也要过这道闸（2026-11-30 第二轮审查）：从安装盘里直接双击 TAVO 时问「移到废纸篓」，一回车就把唯一装好的旧版扔了，
 *  状态栏和钩子却因为没装好而没改，所有终端里的一起断 */
export function shouldRunRenameMigration(packaged: boolean, bundle: string | null, home: string): boolean {
  return packaged && isInstalledBundle(bundle, home)
}

/** 旧的 Eas-Term 是不是正在跑（`ps -axo comm=` 的输出，每行一个可执行文件路径），而当前这个不是它。
 *  两个包内部名字相同、共用一把单实例锁：旧版开着时打开 TAVO，TAVO 拿不到锁就会一声不响地退出，用户以为新版坏了 */
export function legacyHolderRunning(psComm: string, currentBundle: string | null): boolean {
  if (currentBundle && path.basename(currentBundle) === LEGACY_APP_BUNDLE) return false
  const exe = `/${LEGACY_APP_BUNDLE}/Contents/MacOS/Eas-Term`
  return psComm.split('\n').some((l) => l.trimEnd().endsWith(exe))
}
