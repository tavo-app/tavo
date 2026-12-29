// ---------- 手机端（feat/phone-remote） ----------
/** 桌面端界面要看到的那一份手机端状态。
 *  **tokenHash 不在里面** —— 它是凭据表，渲染层没有任何理由拿到它。 */
export interface PhoneStatus {
  enabled: boolean
  /** 服务起来了没有。**不等于局域网口开着**（2026-11-27）：局域网口会随网络开关，关着时 url / secureUrl 为 null、原因在 lanNote；
   *  在外面经隧道连的那条路不受影响 */
  running: boolean
  /** 局域网口没开的原因；开着（或服务没起）为 null。
   *  opening = 正在当前网络上打开；idle = 关着，等有人要用（手机来找 / 打开这一页）就开；
   *  public = 当前网络给这台电脑的是公网地址，不在上面监听；no-address = 没连上局域网 */
  lanNote?: 'opening' | 'idle' | 'public' | 'no-address' | null
  /** 局域网地址，形如 http://192.168.1.20:53412；局域网口没开时为 null。
   *  **这是给浏览器的那个口，明文** —— 自签证书在手机浏览器上是一整页
   *  红色警告，而浏览器又钉不了证书，强行上 TLS 只会训练人点「继续访问」 */
  url: string | null
  /** 给 **app** 的那个口（TLS，指纹钉死）。
   *  **null 表示 TLS 口没起来，而明文口是好的** —— 两件事要分开说，
   *  糊成一个「没起来」的话用户不知道自己该用浏览器还是该修 */
  secureUrl: string | null
  /** app 要钉的公钥指纹（SPKI 的 SHA-256，base64url，43 字符）。
   *  还没建过身份时为 null —— 不在界面上凭空造出一把不存在的密钥 */
  pin: string | null
  /** 隧道（在外面用）。**跟总开关是两件事**，默认关 */
  tunnel: {
    enabled: boolean
    /** off=没开 / connecting=在连 / online=挂上了 / error=有明确原因连不上 */
    state: 'off' | 'connecting' | 'online' | 'error'
    /** 出错时服务器的原话。**「凭证对不上」和「服务器满了」用户的下一步
     *  完全不同**，糊成一个「连不上」等于什么都没说 */
    detail: string | null
    host: string
    port: number
  }
  /** 当前配对码；null = 没在配对 */
  code: string | null
  codeAt: number | null
  /** 有手机扫了码、正在等你点确认时它自报的名字（**不可信**，已过滤控制字符） */
  claimingName: string | null
  /** 正在等确认的那一单的身份。点「允许 / 拒绝」时要原样带回，主进程据此确认你批准的就是弹窗上看到的那一单 */
  claimId: string | null
  /** 在外面绑定（A3）：开关（默认开）；这台电脑登录了 SPB 认证才真正可用 */
  remotePair: boolean
  remoteAvailable: boolean
  /** 正在等确认的那一单是「在外面绑定」时，电脑上要核对的 6 位安全码；局域网配对为 null */
  sas: string | null
  /** 正在等确认的那一单什么时候作废（毫秒时间戳）；没有待确认的为 null */
  pairExpiresAt: number | null
  devices: { id: string; name: string; pairedAt: number; lastSeenAt: number }[]
  /** 操作留痕，最近的排最前。
   *
   *  **手机端唯一的事后依据。** 新建对话不再要求逐次确认（那道闸假设你能碰到
   *  电脑，而这功能就是为够不着电脑时用的），所以这份留痕的分量更重了 ——
   *  它是你回到电脑前唯一能知道「手机上做过什么」的地方。 */
  audit: {
    at: number
    deviceId: string
    deviceName: string
    action: string
    detail: string
    outcome?: 'allowed' | 'denied' | 'expired'
  }[]
  /** 推送（2026-10-21）：App 关着也收提醒。enabled = 电脑上的开关（默认开）；devices = 开了系统通知的手机（设备 id）；
   *  ready = 此刻推不推得出去（ready / no-tunnel 没开隧道 / server-old 隧道服务器还不支持 / off 开关关着） */
  push: { enabled: boolean; devices: string[]; ready: 'ready' | 'no-tunnel' | 'server-old' | 'off' }
}
