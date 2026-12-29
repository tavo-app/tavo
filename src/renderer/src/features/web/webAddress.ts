// 地址栏里打的字该去哪儿：画布浏览器、工作栏里的网页（WebView.tsx）和工作栏新页签的起始页（ShelfWebPages.tsx）共用。
// 有协议头照开；本机地址（localhost / 127.x / 0.0.0.0，可带端口）走 http；像域名（有点、没空格）补 https；其余当搜索词。
export function addressOf(raw: string): { url: string; search: boolean } {
  const u = raw.trim()
  if (!u) return { url: '', search: false }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(u) || u.startsWith('about:')) return { url: u, search: false }
  if (/^(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0)(?::\d+)?(?:[/?#]\S*)?$/i.test(u)) return { url: 'http://' + u, search: false }
  if (/^[^\s]+\.[^\s]+$/.test(u)) return { url: 'https://' + u, search: false }
  return { url: 'https://www.google.com/search?q=' + encodeURIComponent(u), search: true }
}
