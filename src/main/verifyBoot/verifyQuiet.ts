const REMOTE_DEBUG = '--remote-debugging-port'

export interface QuietOpts {
  /** 进程命令行（process.argv），用来识别被调试端口驱动的实例 */
  argv?: readonly string[]
  /** 前台授权的到期时刻（毫秒）；没有授权给 null / 不传 */
  foregroundGrantedUntil?: number | null
  now?: number
}

/** 是不是「被脚本 / agent 驱动的开发期实例」：没打包，且带 EAS_VERIFY / EAS_SMOKE / EAS_QUIET，或带调试端口。静默与实例生命周期（instanceLifecycle.ts）共用这一个判断 */
export function isHarnessInstance(env: NodeJS.ProcessEnv, packaged: boolean, argv: readonly string[] = []): boolean {
  if (packaged) return false
  const driven = argv.some((a) => a === REMOTE_DEBUG || a.startsWith(REMOTE_DEBUG + '='))
  return env.EAS_VERIFY === '1' || env.EAS_SMOKE === '1' || env.EAS_QUIET === '1' || driven
}

export function isVerifyQuiet(env: NodeJS.ProcessEnv, packaged: boolean, o: QuietOpts = {}): boolean {
  if (packaged) {
    // 发版冒烟（scripts/smoke.mjs 起打包好的 app，一分钟）也别抢前台——但正式包不能被一个环境变量改变行为：
    // 必须「EAS_SMOKE=1 **并且**带调试端口」同时成立，用户平时不会同时有这两样（偏好 / 语言 / 首启判定不认 EAS_SMOKE：见 verifyEnv.ts）。
    const driven = (o.argv ?? []).some((a) => a === REMOTE_DEBUG || a.startsWith(REMOTE_DEBUG + '='))
    if (!(env.EAS_SMOKE === '1' && driven)) return false
  } else if (!isHarnessInstance(env, packaged, o.argv ?? [])) return false
  const wantsForeground = env.EAS_VERIFY_FOREGROUND === '1'
  const granted = typeof o.foregroundGrantedUntil === 'number' && o.foregroundGrantedUntil > (o.now ?? Date.now())
  return !(wantsForeground && granted)
}

export function islandHidden(env: NodeJS.ProcessEnv, quietNow: boolean, o: Pick<QuietOpts, 'foregroundGrantedUntil' | 'now'> = {}): boolean {
  if (!quietNow) return false
  const wantsVisible = env.EAS_VERIFY_ISLAND_VISIBLE === '1'
  const granted = typeof o.foregroundGrantedUntil === 'number' && o.foregroundGrantedUntil > (o.now ?? Date.now())
  return !(wantsVisible && granted)
}

/** 启动时算出来的结果，供别处（灵动岛经 osascript 的激活等补丁挡不住的路径）判断 */
let quiet = false
export const setQuietState = (v: boolean): void => { quiet = v }
/** 灵动岛隐身（见 islandHidden）：启动时和 quiet 一起算一次，island.ts 建岛时看 */
let hiddenIsland = false
export const setIslandHiddenState = (v: boolean): void => { hiddenIsland = v }
export const islandHiddenState = (): boolean => hiddenIsland
export const quietState = (): boolean => quiet

/** 只依赖会被改写的那几个方法，真 electron 与测试里的假对象都满足（app.focus 的参数类型不同，所以放宽成 never[] 的函数） */
interface Deps {
  BrowserWindow: { prototype: { show(): unknown; showInactive(): unknown; focus(): unknown; moveTop(): unknown } }
  app: { focus: (...args: never[]) => unknown }
}

/** 安静实例里把一切「把窗口 / app 提到前台」的调用降级：show → showInactive，focus / moveTop / app.focus 不做事。
 *  不用逐处审计主进程里的 show() / focus() —— 灵动岛、助理窗口、二次启动这些路径一并挡住。
 *  挡不住的：经 osascript 另起进程的激活（island.activateAllWindows），那里自己看 quietState()；
 *  还有 new BrowserWindow({ show: true }) 构造时的首次显示（原型补丁够不着，主窗口走 createWindow 的 show:false）。 */
export function downgradeForeground(d: Deps): void {
  const proto = d.BrowserWindow.prototype
  proto.show = function (this: { showInactive(): unknown }) { return this.showInactive() }
  proto.focus = function () { /* 安静实例不抢焦点 */ }
  proto.moveTop = function () { /* 同上 */ }
  d.app.focus = () => { /* 同上 */ }
}
