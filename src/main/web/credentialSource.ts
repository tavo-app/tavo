// 网页节点密码填充的「填充通道」（阶段 D，设计稿 docs/reports/2026-12-14-网页节点密码填充-设计稿.html）。零 electron：
// 账号来源接口、网址匹配规则、在网页隔离环境里跑的两段脚本、发给渲染层的一次性令牌。主进程接线在 passwordFill.ts。
//
// 硬约束（计划阶段 D）：只在 https 顶层页、协议 + 主机 + 端口完全相同时出现；只填主文档里的 type=password；用户点了才填；
// 密码只在主进程里短暂停留，不写盘、不进日志；对话 / MCP / 画布 / 手机端 / 协同板都拿不到。
import { randomUUID } from 'node:crypto'

/** 账号来源的 id。以后加本机密码库（阶段 E）、Bitwarden，往这里加 */
export type SourceId = 'onepassword'

/** 来源对外的状态。弹层按它决定显示什么（见 PasswordKey.tsx） */
export type SourceStatus = 'ready' | 'not-installed' | 'not-enabled' | 'need-account' | 'unsupported' | 'error'

/** 列表里的一项：只有给人看的标题，没有密码，也没有来源里的条目 id（那些留在主进程的令牌里） */
export interface AccountEntry { sourceId: SourceId; itemRef: { vaultId: string; itemId: string }; label: string }

export interface CredentialSource {
  id: SourceId
  status(): Promise<SourceStatus>
  /** origin = originOf() 的结果。只回标题，不取密码（D1） */
  list(origin: string): Promise<AccountEntry[]>
  /** 只在用户选中、要填的那一刻调。调用方用完立刻丢 */
  reveal(itemRef: AccountEntry['itemRef']): Promise<{ username: string; password: string }>
}

/** 页面网址 → 'https://主机[:端口]'；不是 https 一律 null（http 页、本机网页、file 都不填） */
export function originOf(url: string): string | null {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' ? u.origin : null
  } catch {
    return null
  }
}

/** 1Password 条目里的一条网址能不能用在这一页（D3）：比 1Password 的「整个网站」更严 —— 只认完全相同的 origin；
 *  条目设成「从不自动填充」的跳过；没写协议的按 https 补 */
export function websiteMatches(pageOrigin: string, websiteUrl: string, behavior: string): boolean {
  if (behavior === 'Never' || !websiteUrl) return false
  if (originOf(pageOrigin) !== pageOrigin) return false
  const raw = websiteUrl.trim()
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`
  return originOf(withScheme) === pageOrigin
}

/** 隔离环境（executeJavaScriptInIsolatedWorld）的 world id。和别处用的不撞：0 是页面自己，999 是 Electron 的 contextIsolation */
export const PW_WORLD_ID = 1042

// 两段脚本共用：看得见的 type=password（只在主文档里找，不进 iframe）
const VISIBLE_PW = `const vis = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const pw = Array.from(document.querySelectorAll('input[type=password]')).find((el) => vis(el) && !el.disabled && !el.readOnly);`

/** 这一页有没有能填的密码框。只看结构，不读任何框的值 */
export function probeScript(): string {
  return `(() => { ${VISIBLE_PW}
  return !!pw })()`
}

/** 把账号密码写进主文档第一个看得见的密码框，用户名写进同一表单里它前面最近的 text / email / tel 框。
 *  用原生 setter 写（页面改不了隔离环境里的原型），再派发 input / change 让页面框架知道值变了。
 *  返回 'filled' | 'filled-password' | 'no-field' | 'stale'。值以 JSON 字面量嵌入，任何字符都不会改变脚本结构 */
export function fillScript(username: string, password: string, origin: string): string {
  // 第一句就在收到脚本的那个文档里核 origin 与顶层：主进程那两次核的是「最后提交的网址」，
  // 脚本在路上时页面换到别的网站，脚本会落进新文档；这一句是原子的（审查 I1）
  return `(() => { if (location.origin !== ${JSON.stringify(origin)} || window !== window.top) return 'stale';
  ${VISIBLE_PW}
  if (!pw) return 'no-field';
  const all = Array.from((pw.form || document).querySelectorAll('input'));
  let user = null;
  for (let k = all.indexOf(pw) - 1; k >= 0; k--) {
    const t = (all[k].getAttribute('type') || 'text').toLowerCase();
    if ((t === 'text' || t === 'email' || t === 'tel') && vis(all[k]) && !all[k].disabled && !all[k].readOnly) { user = all[k]; break }
  }
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const put = (el, v) => { el.focus(); set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })) };
  const U = ${JSON.stringify(username)};
  if (user && U) put(user, U);
  put(pw, ${JSON.stringify(password)});
  return user && U ? 'filled' : 'filled-password' })()`
}

/** 发给渲染层的一次性令牌：渲染层只拿到随机串，来源里的条目 id、origin 都留在这里。
 *  take 认 guest、用一次就删；换页 / guest 销毁时 forgetGuest 整批作废 */
export function createRefStore<T>(): { issue(guestId: number, v: T): string; take(guestId: number, ref: unknown): T | null; forgetGuest(guestId: number): void } {
  const byGuest = new Map<number, Map<string, T>>()
  return {
    issue(guestId, v) {
      const ref = randomUUID()
      let m = byGuest.get(guestId)
      if (!m) byGuest.set(guestId, (m = new Map()))
      m.set(ref, v)
      return ref
    },
    take(guestId, ref) {
      if (typeof ref !== 'string') return null
      const m = byGuest.get(guestId)
      const v = m?.get(ref)
      if (!m || v === undefined) return null
      m.delete(ref)
      return v
    },
    forgetGuest(guestId) { byGuest.delete(guestId) },
  }
}
