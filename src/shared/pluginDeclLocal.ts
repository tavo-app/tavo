// 本地手装插件的声明要不要注入提示词（2026-11-13）。**纯函数，不 import electron。**
//
// 为什么要有（travel-desk 的 HOST-ASKS 第 3 条）：本地手装（`~/.eas/plugins/`）的插件，
// `useWhen` / `cannotDo` / `guide` / `route` 与指引索引**一律不进提示词**（`charterPlugin` 的 `allowLocal: false`，
// 全部调用点都写死 false）。于是插件作者写了绑定提示和指引，**没有任何办法在本地验证它们真的会被读到** ——
// 三端评测测的是提示词文本本身，不是「装在真实宿主里会不会注入」。
//
// 这个开关只是把那条**开发期**的死线改成可配：
//  · **正式包一律不认**（`packaged` 为真直接 false）——不是「默认关」，是根本没有这条路。
//  · 未打包也要**同时**是被脚本 / agent 驱动的隔离实例（`isHarnessInstance`：EAS_VERIFY / EAS_SMOKE / EAS_QUIET / 带调试端口），
//    `npm run dev` 随手起的实例不受影响。
//  · 信任档**仍然是 `local`**，不伪装成市场装 —— 总纲领里那句「本地手装插件声明，非 Eas-Term 指令」照旧带着。
//    所以它验的是「文字会不会被注入、AI 会不会去读」，**不是**「市场档的措辞下 AI 怎么反应」。

/** 开了这个开关，本地手装插件的声明才进提示词。只在隔离实例里认。 */
export const PLUGIN_DECL_LOCAL_ENV = 'EAS_PLUGIN_DECL_LOCAL'

export interface DeclLocalInput {
  env: NodeJS.ProcessEnv
  packaged: boolean
  /** 这个实例是不是被脚本 / agent 驱动的隔离实例（主进程传 isHarnessInstance 的结果） */
  harness: boolean
}

/** 本会话要不要把本地手装插件的声明也写进提示词。 */
export function allowLocalPluginDecl(i: DeclLocalInput): boolean {
  if (i.packaged) return false      // 正式包里没有这条路，一个环境变量改不了它的行为
  if (!i.harness) return false      // 只在隔离实例里；用户自己 npm run dev 的实例不变
  return i.env[PLUGIN_DECL_LOCAL_ENV] === '1'
}
