// Google 登录页 / 拦截页判定 —— 零 electron，只用 URL。
// 内置浏览器里 Google 会拒绝嵌入式网页视图登录（拦截页 /signin/rejected），
// 这里只负责认出「这是登录页 / 拦截页」和「去系统浏览器该打开哪个网址」，
// 提示条与打开动作在 localPageSession.ts / LocalPageBar.tsx。

export type GooglePage = 'signin' | 'blocked'

const GOOGLE_ACCOUNTS_HOST = 'accounts.google.com'
const SIGNIN_PREFIXES = ['/v3/signin', '/signin', '/ServiceLogin', '/AccountChooser', '/InteractiveLogin', '/o/oauth2']
const ACCOUNTS_HOME = 'https://accounts.google.com/'

function parse(url: string): URL | null {
  try {
    return new URL(url)
  } catch {
    return null
  }
}

export function googlePageOf(url: string): GooglePage | null {
  const u = parse(url)
  if (!u || u.protocol !== 'https:' || u.hostname !== GOOGLE_ACCOUNTS_HOST) return null
  const path = u.pathname
  const lower = path.toLowerCase()
  if (lower.includes('/signin/rejected') || lower.includes('deniedsigninrejected')) return 'blocked'
  if (SIGNIN_PREFIXES.some((p) => path.startsWith(p))) return 'signin'
  return null
}

// continue 只认 Google 自家网址：提示条不显示网址，不限主机的话网页能借这个按钮把系统浏览器带到仿冒登录页
const isGoogleHost = (h: string) => h === 'google.com' || h.endsWith('.google.com')

/** 去系统浏览器时打开的网址：登录页原样；拦截页回到上一个登录页，或它带的 continue（只认 https 的 google.com 及子域），否则账号首页。 */
export function googleOpenTarget(url: string, lastSignin: string | null): string {
  const page = googlePageOf(url)
  if (page === 'signin') return url
  if (page === 'blocked' && lastSignin && googlePageOf(lastSignin) === 'signin') return lastSignin
  const cont = parse(url)?.searchParams.get('continue')
  if (cont) {
    const c = parse(cont)
    if (c && c.protocol === 'https:' && !c.username && !c.password && isGoogleHost(c.hostname)) return c.toString()
  }
  return ACCOUNTS_HOME
}
