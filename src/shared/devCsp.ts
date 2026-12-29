// 开发态 CSP 补丁（2026-10-11，渲染层爆炸半径收口 C）。
//
// index.html / island.html 里写的是**正式包**的 CSP：connect-src 不再含裸 `ws:`。
// 原来那个 `ws:` 只为 vite 的 HMR，但它放行的是「任意主机的明文 WebSocket」——
// 渲染层一旦被注入脚本，就能把数据经 ws://任意地址 送出去。全仓 grep 过，渲染层自己不开 WebSocket。
// 开发态（vite serve）HMR 仍要连本机 dev server，所以只在 serve 时由 electron.vite.config.ts
// 的插件把本机回环的 ws 加回去；`vite build` 不经过这里，正式包里不会出现 ws。
//
// 纯字符串函数，不碰 electron / fs（src/shared 的规矩），单测直接 import。

export const DEV_WS_SOURCES = ['ws://localhost:*', 'ws://127.0.0.1:*'] as const

/** 给 HTML 里 CSP meta 的 connect-src 追加开发态 HMR 用的本机 ws 源；没有 connect-src 指令就原样返回。 */
export function withDevConnectSources(html: string): string {
  return html.replace(/(connect-src)([^;"]*)/, (_m, name: string, rest: string) => {
    const have = new Set(rest.trim().split(/\s+/).filter(Boolean))
    const add = DEV_WS_SOURCES.filter((s) => !have.has(s))
    return add.length ? `${name}${rest.replace(/\s+$/, '')} ${add.join(' ')}` : `${name}${rest}`
  })
}

/** 取 HTML 里 CSP 的 connect-src 源列表（测试与验收脚本用） */
export function connectSources(html: string): string[] {
  const m = html.match(/connect-src([^;"]*)/)
  return m ? m[1].trim().split(/\s+/).filter(Boolean) : []
}
