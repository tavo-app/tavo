// 首启面板连续出错的计数（2026-11-28 发版前修复）：sessionStorage 跨「重新加载」留着，渲染成功一次就清零。
// 第一次出错：「重新加载」；重载后还错（计数 ≥ 2）：FirstRunFallback 换第二档说法 ＋「复制错误信息」。纯逻辑，有单测（firstRunCrash.test.ts）。
// 存储读写全包 try：拿不到 sessionStorage（隐私模式、被禁）就当第一次，不能让兜底自己再抛错。

import { PRODUCT_NAME } from '../../../../../shared/brand.ts'

export const FIRST_RUN_CRASH_KEY = 'eas.firstRunCrash'

/** 之前已经连续错了几次（没有 / 读不出 = 0）。只读：兜底在渲染里调它（React 出错恢复时会把兜底多渲染一遍，渲染里不能写） */
export function peekFirstRunCrash(s: Pick<Storage, 'getItem'> | undefined): number {
  try {
    const v = Number(s?.getItem(FIRST_RUN_CRASH_KEY))
    return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0
  } catch { return 0 }
}

/** 把「这是连续第 n 次」记下来（兜底提交之后、effect 里调一次） */
export function recordFirstRunCrash(s: Pick<Storage, 'setItem'> | undefined, n: number): void {
  try { s?.setItem(FIRST_RUN_CRASH_KEY, String(n)) } catch { /* 记不下就每次都算第一次 */ }
}

/** 首启内容渲染成功：清零 */
export function clearFirstRunCrash(s: Pick<Storage, 'removeItem'> | undefined): void {
  try { s?.removeItem(FIRST_RUN_CRASH_KEY) } catch { /* 同上 */ }
}

/** 「复制错误信息」复制出去的那段：版本、第几次、错误一行、堆栈前几行（给用户转给我们，界面上不显示） */
export function crashReport(error: Error, version: string, count: number): string {
  // 路径只留文件名：装在 ~/Applications、开发目录、Windows 用户目录下时，完整路径里有用户名。
  // 堆栈和错误一行（ENOENT / EACCES 这类会带 open '/Users/…/prefs.json'）都过同一道
  const stack = (error.stack ?? '').split('\n').slice(1, 9).map(stripPaths).join('\n')
  return [`${PRODUCT_NAME} ${version} · first-run render error · attempt ${count}`, `${error.name || 'Error'}: ${stripPaths(error.message || String(error))}`, stack].filter(Boolean).join('\n')
}
/** 绝对路径 → 文件名。引号里的整段先处理（路径里可以有空格，如 Application Support），再处理不带引号、到空白或括号为止的 */
function stripPaths(text: string): string {
  return text
    .replace(/(['"])((?:file:\/\/)?(?:[A-Za-z]:)?[\\/][^'"]*?[\\/])([^\\/'"]+)\1/g, '$1$3$1')
    .replace(/(?:file:\/\/)?(?:[A-Za-z]:)?[\\/][^\s()'"]*[\\/]([^\\/\s()'"]+)/g, '$1')
}
