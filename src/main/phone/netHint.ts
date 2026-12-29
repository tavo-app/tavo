// 手机报「我现在连着哪些私有网络」的那个请求头（2026-11-27，手机同网络自动走局域网 · 第二步）。**纯函数**。
//
// ── 为什么要有它 ─────────────────────────────────────────────────────
// 第一步定的规矩是「已配对的手机经隧道来了，就在电脑当前的网络上打开局域网口」（lanFollow.ts）。它凭的是那台手机的令牌，
// 说明得了「是你的手机」，说明不了「手机就在这个网络上」：手机在外面用流量、经中转用着电脑的时候，笔记本换到哪个私有网络
//（咖啡馆、酒店）就在哪开口，而那个网络里并没有要用它的手机。独立评审当时指出，记进了第二步。
// 现在新版 App 在每个经隧道、带令牌的请求上带一个头，写着手机此刻连着的私有网络（网络号 / 前缀长度，可以有几个）；
// 电脑只在自己有地址落在其中一个里面时，才因为这台手机来而开口。
//
// ── 它挡得住什么、挡不住什么 ─────────────────────────────────────────
// 挡得住：手机只有蜂窝（一个私有网络都没有）、手机在另一个网段的 Wi-Fi 上——这两种时候电脑不再为它开口。
// 挡不住：**两边的网络号碰巧一样**。家里和咖啡馆都是 192.168.1.0/24 这种事很常见，手机在家、电脑在咖啡馆时照样对得上，
//   电脑会在咖啡馆开口（和第一步的行为一样，没有更糟）。网络号相同不等于同一个网络，这里没有办法分辨。
// 它也不是鉴权：这个头只从**验过令牌**的请求里读（server.ts），已配对的手机乱报，最多让电脑按第一步的规矩开口。
// 还有一种它会挡住、但其实连得通的情况：家里分了几个网段、互相能路由（手机在 192.168.2.x，电脑在 192.168.1.x）。
//   这时电脑不会因为手机来而开口；启动时开的、同一个地址回来时开的、人在电脑上打开手机面板时开的，都不受影响。
//
// ── 写法（两边共用的样例在 ios/EasKit/Tests/EasNetTests/Fixtures/net-hint.json）────────────────────
//   X-Eas-Net: 192.168.1.0/24            一个网络
//   X-Eas-Net: 192.168.1.0/24,172.20.10.0/28   几个（Wi-Fi + 开着的个人热点）
//   X-Eas-Net: -                          手机不在任何私有网络上（只有蜂窝）
//   不带这个头                            旧版 App（或网页版）：照第一步的规矩，不看网络
// App 那一头：ios/EasKit/Sources/EasNet/LocalNets.swift。改写法两边一起改（13 的跨文件同步清单里有这一行）。

/** Node 给的请求头键一律小写 */
export const NET_HINT_HEADER = 'x-eas-net'

/** 一个 IPv4 网络：网络号（32 位无符号整数）+ 前缀长度 */
export interface Net {
  base: number
  bits: number
}

/** 整个头最长多少个字符、最多看几条。一台手机同时连着的私有网络不会超过两三个，多出来的只可能是写错了或者有人在试探 */
const MAX_LEN = 256
const MAX_NETS = 8

function ipv4(s: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s)
  if (!m) return null
  const o = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]
  if (o.some((n) => n > 255)) return null
  return ((o[0] << 24) | (o[1] << 16) | (o[2] << 8) | o[3]) >>> 0
}

/** 前缀长度 → 掩码。JS 的移位只看低 5 位，`<< 32` 等于不移，所以 0 单独写 */
const maskOf = (bits: number): number => (bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0)

/**
 * 整段都落在私有地址里（RFC 1918 的三段），而且放得下另一台设备。
 * 只看网络号开头不够：`10.0.0.0/7` 开头是 10，范围却伸到了 11.x——电脑的私有地址永远落不进公网范围里，但规矩要写对。
 * /31、/32 是点对点，里面没有「另一台设备」。
 */
function privateNet(base: number, bits: number): boolean {
  if (bits > 30) return false
  const a = base >>> 24
  const b = (base >>> 16) & 255
  if (a === 10) return bits >= 8
  if (a === 172 && b >= 16 && b <= 31) return bits >= 12
  if (a === 192 && b === 168) return bits >= 16
  return false
}

/**
 * 读这个头。
 * · 没带（`undefined`）→ `null`：旧版 App，调用方照第一步的规矩办。**别把它和空表混为一谈**。
 * · 带了 → 一张表，可能是空的：手机不在任何私有网络上，或者写的东西一条都不能用。带了头就按新版的规矩办，不退回旧版——
 *   退回去的话，写坏一个头就等于把收紧关掉了。
 * 写的是地址不是网络号（`192.168.1.37/24`）也认，按前缀长度抹掉主机位。
 */
export function parseNetHint(raw: string | string[] | undefined): Net[] | null {
  if (raw === undefined) return null
  const text = (Array.isArray(raw) ? raw.join(',') : raw).trim()
  if (text.length > MAX_LEN) return []
  const out: Net[] = []
  for (const part of text.split(',').slice(0, MAX_NETS)) {
    const m = /^(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\/(\d{1,2})$/.exec(part.trim())
    if (!m) continue
    const addr = ipv4(m[1])
    const bits = Number(m[2])
    if (addr === null || bits > 32) continue
    const base = (addr & maskOf(bits)) >>> 0
    if (!privateNet(base, bits)) continue
    if (!out.some((n) => n.base === base && n.bits === bits)) out.push({ base, bits })
  }
  return out
}

/** 电脑的这个地址在不在手机报的某个网络里。地址写法不对一律不在 */
export function inNets(addr: string, nets: readonly Net[]): boolean {
  const a = ipv4(addr)
  if (a === null) return false
  return nets.some((n) => ((a & maskOf(n.bits)) >>> 0) === n.base)
}
