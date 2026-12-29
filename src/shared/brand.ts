// 产品对外的名字（2026-11-30 起叫 TAVO，旧名 Eas-Term）。
//
// **显示给人看、写给 AI 读的产品名一律从这里取**，别再写死，也别拿 `app.getName()` 当显示名：
// 内部名字故意没改 —— package.json 顶层 productName 仍是 Eas-Term，它决定 `app.getName()`，
// 进而决定数据目录（~/Library/Application Support/Eas-Term）、钥匙串桶（「Eas-Term Safe Storage」）、
// 单实例锁和密钥柜认库主人的比对（secrets.ts）。改它 = 老用户的数据和密钥全部「消失」，
// 2026-11-30 用探针包实测过（docs/reports/2026-11-30-TAVO-改名影响盘点.html「P0 结果」）。
// 安装包 / .app / Dock / 菜单栏 / Windows 程序名走 package.json 的 build.productName（TAVO）。
//
// 同样故意保留旧名的接口标识（改了会让老配置、老插件、老对话失效）：MCP 服务名 `eas-term`、
// 托管区标记 `eas-term:begin`、插件 id `eas:*`、`EAS_*` 环境变量、`.eas/` 目录、隧道主机名后缀。
// 渲染层 index.html 的 <title> 也保持 Eas-Term —— 三百多个验收脚本按它找主窗口；
// 用户看到的窗口标题由主进程设成 PRODUCT_NAME，并拦住页面标题覆盖它（main/index.ts）。

/** 产品名：界面、通知、提示词里都用它 */
export const PRODUCT_NAME = 'TAVO'

/** 改名前的名字：只用于认出旧版本留下的东西、或在说明里写「原 Eas-Term」 */
export const LEGACY_PRODUCT_NAME = 'Eas-Term'

/** 英文副标题（TAVO 四个字母的来历） */
export const PRODUCT_TAGLINE_EN = 'Team of Agents, Visually Orchestrated'
