// 配对的两样记录，都只在内存里：
//   ① 「领取凭据」：POST /pair 成功时只回给提交方一次，GET /pair/wait 凭它取 token。
//      原来 /pair/wait 不认人，电脑上点了允许之后谁先来拉谁拿走 token（2026-10-02 补上）。只存 SHA-256；比较定长，不给按字节试的机会。
//   ② 「这张配对码归谁」（2026-11-27）：第一个出示它的来源地址。
// 纯模块（只用 node:crypto），node --test 直接跑。
//
// ── 一张配对码只归第一个出示它的来源 ──────────────────────────────────
// 原来「同一张码谁后提交谁顶掉前一个」对所有来源都成立，理由是「电脑上显示的是后来者的名字，你点允许认的就是它」。
// 这个理由在明文口上站不住。网页版配对走明文，而且**码出现在网络上的时间比用户按「连接」早**：二维码是一个地址
//（http://<电脑>:<端口>/?c=<配对码>…），手机相机一扫，浏览器打开页面的那个请求就把码带出去了，页面只是把码填进输入框、
// 等用户自己按「连接」。同一个网络里旁听的人这时已经拿到码，还能从同一个请求看出手机会自报什么名字。
//   · 按原来的规矩，他等手机提交之后再提交一次，就顶掉了手机那一单；
//   · 只改成「先提交的赢」也不行（第一版就是这么改的，独立评审指出来）：他比手机早好几秒拿到码，先提交的正是他。
// 两种顺序下电脑上弹出来的确认窗都一模一样，你点了允许，凭证给的是他。
// 所以归属从**第一次出示**算起：打开带码的页面（server.ts 的 GET /）就算，提交配对且码对了也算。之后别的来源再拿这张码来，
// server.ts 在调 pairing.claim 之前先问 heldByOther——不收，连「码对不对」都不告诉它，它也就不能拿错码把这张码打作废
//（这只在码**已经有主人之后**成立：码刚显示出来、还没人出示的那几秒里，谁连发五次错码照样能让它作废，这是原有的限次）。
// 同一个来源想怎么重试都行（页面刷新、没收到回包再发一次、先用浏览器打开又改用 App 扫）。
//
// ── 它实际挡住什么、挡不住什么（两轮独立评审之后照实写，别往大了说）──────────
// 挡住的：这张码已经有设备在用之后，另一台设备再拿它来——有人拍到 / 看到了屏幕上的码、同一个网络里的人事后拿到了码、
//         或者你自己换了一台设备扫同一张码。原来这些都会顶掉先来的那一单。
//         还有「先用相机扫码看了一眼网页（码这时露在明文里）、再改用 App 配对」：App 走 TLS，凭证抓不到，
//         旁听的人唯一的路就是拿这张码冒领，现在被这条规矩挡住。
// 挡不住的：
//   · **网页版本身。** 它走明文，旁听的人根本不用抢配对码：配对完成时发回去的凭证、之后每个请求带的凭证都在明文里，抓到就能用。
//     这条规矩对「用网页版、又被人旁听」几乎没有增益。要防旁听只能用 App（TLS + 钉证书）；界面上一直写着「局域网明文连接」。
//   · **既能旁听、又能让手机第一个请求落空的人。** 码出现在网络上，和服务端处理到这个请求，是两件事：他先把明文口的连接名额占满
//     （serverLimits.ts 的 LAN_LIMITS：128 条），手机带码的请求一进来就被关掉，码却已经发出去了；他腾出一条连接、用这张码，
//     就成了第一个出示的。干扰 Wi-Fi 让手机那一帧丢掉也是一样。
//   · 能改包的中间人；和手机共用一个来源地址的设备（接在同一个子路由后面）；看得见电脑屏幕、赶在你前面扫码的人。
// 后面几种情况下，你的手机会连不上、或者被告知「这张码被另一台设备用了」——这时别去点允许，换一张码。
// 要根治得让码不上网：二维码里放一把只走「屏幕 → 摄像头」的密钥，网络上只传用它算出来的校验值，网页版也要做密钥确认。
// 那是另一件事（要改二维码的内容，牵涉已发布的 App 怎么解析），没做。
import crypto from 'node:crypto'

export interface ClaimSlot {
  /** 发一张新的领取凭据，**顶掉上一张** */
  issue(): string
  matches(claim: string): boolean
  /**
   * 有来源出示了这张配对码。调用方要先确认 `code` 就是此刻有效的那一张——这里不验码，只记归属。
   * 这张码还没有主人就记下它；返回这个来源是不是主人。说不出来源的（连接已经断了）不能成为主人。
   */
  present(code: string, from: string | undefined): boolean
  /** 这张码已经有主人，而且不是这个来源。没人出示过 → false；说不出自己来源的一律算别人 */
  heldByOther(code: string, from: string | undefined): boolean
  /** 别的来源拿这张码来被拒了，这一次要不要留痕：每张码只记第一次（不然反复提交就能把留痕冲掉）。码还没有主人 → false */
  noteDenied(code: string): boolean
  /** 这一单结束（token 取走 / 被拒绝 / 过期）：凭据和归属一起清 */
  clear(): void
}

const hash = (s: string): Buffer => crypto.createHash('sha256').update(s).digest()
/** 同一台设备的地址在双栈监听上可能写成 ::ffff:a.b.c.d */
const sourceOf = (from: string | undefined): string => (from ?? '').replace(/^::ffff:/i, '')

export function createClaimSlot(): ClaimSlot {
  let current: Buffer | null = null
  /** 只记当前这一张码：换了码（电脑上重新生成）归属从头算 */
  let owned: { code: Buffer; source: string; denied: boolean } | null = null
  const ownedIs = (code: string): boolean => !!owned && !!code && crypto.timingSafeEqual(hash(code), owned.code)
  return {
    issue() {
      const c = crypto.randomBytes(24).toString('base64url')
      current = hash(c)
      return c
    },
    matches(claim) {
      if (!current || !claim) return false
      return crypto.timingSafeEqual(hash(claim), current)
    },
    present(code, from) {
      const who = sourceOf(from)
      if (!code || !who) return false
      if (!ownedIs(code)) owned = { code: hash(code), source: who, denied: false }
      return owned!.source === who
    },
    heldByOther(code, from) {
      if (!ownedIs(code)) return false
      const who = sourceOf(from)
      return !who || who !== owned!.source
    },
    noteDenied(code) {
      if (!ownedIs(code) || owned!.denied) return false
      owned!.denied = true
      return true
    },
    clear() {
      current = null
      owned = null
    }
  }
}
