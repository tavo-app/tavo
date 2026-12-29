// 复制「安装命令」到剪贴板。**只复制，永远不执行** —— 远程技能目录那条线从设计到现在的硬边界
//（docs/plans/2026-11-12-skill-scenario-discovery-design.md §4.4：纯文本 + 复制按钮，demo 和设计都不跑命令）。
//
// 技能库的「场景」和「地图」两页共用：同一件事别各写一套，
// 尤其是这层兜底 —— 2026-11-13 整分支评审点名过「复制失败要有反馈」，兜底路径自己也可能抛
//（某些受限环境下 `execCommand` 本身会抛 DOMException），所以里面那层 try/catch 不能省：
// 异常原样抛出去的话，调用处 `onClick={() => void copy(...)}` 的 `void` 只丢弃返回值、不 catch reject，
// 用户会什么提示都看不到。
import type { I18nKey } from '../../../../shared/i18n/index.ts'

export async function copyInstallCommand(
  install: string,
  say: (text: string, bad?: boolean) => void,
  t: (key: I18nKey) => string
): Promise<void> {
  try {
    await navigator.clipboard.writeText(install)
    say(t('scenarioPacks.remote.copied'))
  } catch {
    let ta: HTMLTextAreaElement | null = null
    try {
      ta = document.createElement('textarea')
      ta.value = install
      ta.style.position = 'fixed'
      ta.style.top = '-1000px'
      document.body.appendChild(ta)
      ta.select()
      const ok = document.execCommand('copy')
      say(ok ? t('scenarioPacks.remote.copied') : t('scenarioPacks.remote.copyFailed'), !ok)
    } catch {
      say(t('scenarioPacks.remote.copyFailed'), true)
    } finally {
      ta?.remove()
    }
  }
}
