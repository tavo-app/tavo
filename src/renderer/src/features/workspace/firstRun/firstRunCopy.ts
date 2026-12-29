// 权限屏 P 第 3 层用到的两个纯函数（首启 C 期任务 2；设计稿 docs/superpowers/specs/2026-11-25-首次启动引导-design.md 4.2「P 权限」那一行）。
//   · moreSummaryKey：右边那颗「匿名统计、额度读取：都开」—— 收起时就写出取值，不写「点开看」。坏文件预选全收紧时它自然就是「都关」。
//     Windows 没有额度那一行（钥匙串只在 macOS），摘要只说统计。
//   · otherLang：标题行右端的语言按钮永远是另一种语言。
import type { I18nKey } from '../../../../../shared/i18n/index.ts'

export function moreSummaryKey(c: { telemetry: boolean; quotaApiConsent: boolean }, platform: string): I18nKey {
  if (platform === 'win32') return c.telemetry ? 'settings.firstRun.moreStatsOn' : 'settings.firstRun.moreStatsOff'
  if (c.telemetry && c.quotaApiConsent) return 'settings.firstRun.moreBothOn'
  if (!c.telemetry && !c.quotaApiConsent) return 'settings.firstRun.moreBothOff'
  return c.telemetry ? 'settings.firstRun.moreStatsOnly' : 'settings.firstRun.moreQuotaOnly'
}

/** A 屏点了「安装」（带命令）还是「登录」：子状态从哪一屏起。和 setSetup 同一次更新里定，免得标题先按上一回的子状态淡出一次
 *  （终审：第一次点登录淡出的是「正在装」，装失败退回再装淡出的是「没装上」，fr-swap 播两遍）。取值同 ConnectProgress 的 ProgressPhase */
export function entryPhase(cmd: string | undefined): 'installing' | 'login' {
  return cmd ? 'installing' : 'login'
}

export function otherLang(ui: 'zh' | 'en'): 'zh' | 'en' {
  return ui === 'zh' ? 'en' : 'zh'
}
