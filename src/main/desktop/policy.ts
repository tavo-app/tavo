// 操作电脑的规则（2026-12-21）：哪些窗口不许看、哪些动作要用户点头、哪些直接不做。纯函数，policy.test.ts 直接跑。
//
// 词表判断不可能百分之百，所以宁多勿少：多问一次是烦，少问一次可能是一笔付款。
// 窗口名单是另一道底：终端、带终端的编辑器、别的 AI 应用、密码管理器、系统设置一律不碰——
// AI 能在终端里打字，就等于绕开了它自己的命令权限。
//
// 应用认 bundle id。**认不出是谁的窗口一律不许看**（同一窗口可能给出好几个 id：外层应用 + 内层 Helper，命中一个就拦）。

export interface DesktopElement {
  element_index: number
  element_token?: string
  role?: string
  subrole?: string | null
  label?: string | null
  title?: string | null
  description?: string | null
  value?: unknown
  parent_index?: number | null
  enabled?: boolean
  screenshot_frame?: { x: number; y: number; w: number; h: number } | null
}

const SELF = ['com.biily.easterm']
/** 结尾带点的按前缀认 */
const HIDDEN_APPS = [
  // 笔纵画板：生图只能由 AI 直接调它的工具（同旧插件 resources/plugins/computer/lib/guard.ts）
  'com.bizone.canvas',
  // 终端
  'com.apple.terminal', 'com.googlecode.iterm2', 'com.mitchellh.ghostty', 'net.kovidgoyal.kitty', 'org.alacritty', 'io.alacritty', 'com.github.wez.wezterm', 'dev.warp.', 'co.zeit.hyper', 'org.tabby', 'com.raphaelamorim.rio', 'dev.commandline.',
  // 自带终端或能跑脚本的
  'com.microsoft.vscode', 'com.microsoft.vscodeinsiders', 'com.vscodium', 'com.todesktop.', 'com.exafunction.windsurf', 'com.jetbrains.', 'dev.zed.', 'com.sublimetext.', 'com.apple.dt.', 'com.google.android.studio', 'com.trae.', 'dev.kiro.',
  'com.apple.scripteditor2', 'com.apple.automator', 'com.apple.shortcuts',
  // 别的 AI 应用：让一个 AI 去指挥另一个，等于借它的权限
  'com.anthropic.', 'com.openai.',
  // 远程桌面与虚拟机：里面是另一台电脑，上面这些名单管不到它
  'com.netease.uuremote', 'com.apple.screensharing', 'com.microsoft.rdc.', 'com.teamviewer.', 'com.philandro.', 'com.oray.', 'com.realvnc.', 'com.parallels.', 'com.vmware.', 'com.utmapp.', 'org.virtualbox.', 'tv.parsec.', 'com.carriez.', 'com.todesk.',
  // 密码与钥匙串
  'com.1password.', 'com.agilebits.', 'com.apple.keychainaccess', 'com.apple.passwords', 'com.bitwarden.', 'com.lastpass.', 'com.dashlane.', 'me.proton.pass.', 'org.keepassxc.', 'in.sinew.enpass',
  // 系统设置与系统自己的授权框
  'com.apple.systempreferences', 'com.apple.securityagent', 'com.apple.loginwindow', 'com.apple.localauthentication.', 'com.apple.usernotificationcenter', 'com.apple.coreservices.uiagent', 'com.apple.installer', 'com.apple.diskutility', 'com.apple.activitymonitor'
]
const HIDDEN_TITLE = /password|passcode|passphrase|secret|token|api ?key|credential|密码|口令|密钥|私钥|凭证|令牌/i

export type HiddenWhy = 'self' | 'app' | 'title' | 'unknown'
export function windowHidden(w: { bundles: readonly string[]; title: string }): HiddenWhy | null {
  const ids = w.bundles.map(b => b.toLowerCase()).filter(Boolean)
  if (!ids.length) return 'unknown'
  const hit = (list: readonly string[]): boolean => ids.some(id => list.some(x => x.endsWith('.') ? id.startsWith(x) : id === x))
  if (hit(SELF)) return 'self'
  if (hit(HIDDEN_APPS)) return 'app'
  return HIDDEN_TITLE.test(w.title) ? 'title' : null
}

// ── 动作 ─────────────────────────────────────────────────────────

export type DesktopStep =
  | { do: 'click'; row: number }
  | { do: 'click'; x: number; y: number }
  | { do: 'drag'; x: number; y: number; to_x: number; to_y: number }
  | { do: 'fill'; row: number; text: string }
  | { do: 'key'; keys: string[]; row?: number }
  | { do: 'scroll'; direction: 'up' | 'down' | 'left' | 'right'; pages: number; row?: number }

export const MAX_STEPS = 12
export const MAX_FILL = 4_000

const isInt = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi

/** 参数按白名单重建，不透传。返回字符串 = 哪里不对（给 AI 看）。 */
export function parseSteps(raw: unknown): DesktopStep[] | string {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_STEPS) return `steps 要是 1–${MAX_STEPS} 步的数组`
  const out: DesktopStep[] = []
  for (const [i, s] of raw.entries()) {
    const at = `第 ${i + 1} 步`
    if (!s || typeof s !== 'object') return `${at} 不是对象`
    const r = s as Record<string, unknown>
    const row = r.row
    if (row !== undefined && !isInt(row, 0, 100_000)) return `${at} 的 row 要是元素表里的编号`
    if (r.do === 'click') {
      if (row !== undefined) out.push({ do: 'click', row: row as number })
      else if (isInt(r.x, 0, 10_000) && isInt(r.y, 0, 10_000)) out.push({ do: 'click', x: r.x, y: r.y })
      else return `${at} 的 click 要给 row，或截图上的整数 x、y`
    } else if (r.do === 'drag') {
      if (![r.x, r.y, r.to_x, r.to_y].every(v => isInt(v, 0, 10_000))) return `${at} 的 drag 要给截图上的整数 x、y、to_x、to_y`
      out.push({ do: 'drag', x: r.x as number, y: r.y as number, to_x: r.to_x as number, to_y: r.to_y as number })
    } else if (r.do === 'fill') {
      if (row === undefined || typeof r.text !== 'string') return `${at} 的 fill 要给 row 和 text`
      if (r.text.length > MAX_FILL) return `${at} 的文字太长（最多 ${MAX_FILL} 字）`
      out.push({ do: 'fill', row: row as number, text: r.text })
    } else if (r.do === 'key') {
      if (!Array.isArray(r.keys) || !r.keys.length || r.keys.length > 4 || r.keys.some(k => typeof k !== 'string')) return `${at} 的 key 要给 keys 数组`
      out.push({ do: 'key', keys: (r.keys as string[]).map(normKey), ...(row !== undefined ? { row: row as number } : {}) })
    } else if (r.do === 'scroll') {
      if (!['up', 'down', 'left', 'right'].includes(r.direction as string)) return `${at} 的 scroll 要给 direction`
      const pages = r.pages ?? 1
      if (!isInt(pages, 1, 10)) return `${at} 的 pages 要是 1–10`
      out.push({ do: 'scroll', direction: r.direction as 'up', pages, ...(row !== undefined ? { row: row as number } : {}) })
    } else return `${at} 的 do 只能是 click / drag / fill / key / scroll`
  }
  return out
}

function normKey(k: string): string {
  const s = k.trim().toLowerCase()
  return ({ command: 'cmd', meta: 'cmd', '⌘': 'cmd', control: 'ctrl', '⌃': 'ctrl', alt: 'option', opt: 'option', '⌥': 'option', '⇧': 'shift', enter: 'return', esc: 'escape', del: 'delete', backspace: 'delete', ' ': 'space', arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right' } as Record<string, string>)[s] ?? s
}

const PLAIN_KEYS = new Set(['tab', 'escape', 'up', 'down', 'left', 'right', 'pageup', 'pagedown', 'home', 'end'])
/** 只放行这些组合键，其余一律不按。拷贝 / 粘贴不在里面：不碰用户的剪贴板 */
const COMBOS = new Set(['cmd+a', 'cmd+z', 'cmd+shift+z', 'cmd+f', 'cmd+g', 'cmd+s', 'cmd+n', 'cmd+t', 'cmd+r', 'cmd+l', 'cmd+[', 'cmd+]', 'cmd+0', 'cmd+=', 'cmd+-', 'cmd+up', 'cmd+down', 'cmd+left', 'cmd+right', 'shift+tab'])

const RISKY_ZH = /发送|发布|发表|提交|付款|支付|购买|下单|结算|结账|预订|删除|移除|移到废纸篓|清空|清除|抹掉|注销|退出登录|登出|转账|汇款|提现|充值|订阅|续费|授权|允许|同意|批准|接受|安装|卸载|更新|重置|还原|恢复|推送|合并|部署|上传|分享|共享|邀请|拨打|呼叫|接听|确认|确定|覆盖|替换|不存储|不保存|放弃|解散|退出|离开|拉黑|举报|打赏|赠送|签署|运行|执行|回复|转发|评论|完成交易|保存更改/
const RISKY_EN = /\b(send|post|publish|tweet|submit|pay|payment|purchase|buy|order|checkout|check out|book|reserve|delete|remove|erase|discard|clear|empty|trash|log ?out|sign ?out|quit|leave|transfer|withdraw|top up|donate|tip|gift|subscribe|unsubscribe|renew|upgrade|authori[sz]e|allow|grant|approve|accept|agree|install|uninstall|update|reset|restore|revert|push|merge|deploy|release|upload|share|invite|call|answer|confirm|ok|yes|overwrite|replace|don.?t save|block|report|sign|run|execute|reply|forward|comment|revoke|deactivate|place)\b/i
export const riskyText = (s: string): boolean => RISKY_ZH.test(s) || RISKY_EN.test(s)

const CHAT_APPS = ['com.tencent.', 'com.electron.lark', 'com.bytedance.', 'com.larksuite.', 'com.alibaba.dingtalk', 'com.apple.mobilesms', 'com.apple.mail', 'com.tinyspeck.slackmacgap', 'com.hnc.discord', 'ru.keepcoder.telegram', 'org.telegram.', 'net.whatsapp.', 'com.microsoft.teams', 'com.microsoft.outlook', 'com.readdle.', 'org.mozilla.thunderbird', 'org.whispersystems.', 'jp.naver.line', 'com.facebook.', 'notion.id']
const SECRET_FIELD = /password|passcode|passphrase|\bpin\b|cvv|cvc|card number|security code|verification code|one.?time|\botp\b|api ?key|secret|密码|口令|验证码|校验码|卡号|安全码|密钥|私钥/i

const TEXT_ROLES = new Set(['AXTextField', 'AXTextArea', 'AXComboBox', 'AXSearchField'])
const own = (e: DesktopElement): string => [e.label, e.title, e.description, typeof e.value === 'string' && !TEXT_ROLES.has(e.role ?? '') ? e.value : ''].filter((x, i, a): x is string => !!x && a.indexOf(x) === i).join(' ')

/** 这个元素上写着什么：自己的字，加上它里面的字（网页按钮的文字常在子节点上） */
export function elementText(e: DesktopElement, all: readonly DesktopElement[], notes: readonly DesktopElement[] = []): string {
  const out = [own(e)]
  const inside = new Set([e.element_index])
  // 元素表是深度优先的：父在子前，一遍就够
  for (const x of all) if (x.parent_index != null && inside.has(x.parent_index) && x.element_index !== e.element_index) { inside.add(x.element_index); out.push(own(x)) }
  for (const n of notes) if (n.parent_index != null && inside.has(n.parent_index)) out.push(own(n) || (typeof n.value === 'string' ? n.value : ''))
  return [...new Set(out.filter(Boolean))].join(' ').slice(0, 300)
}

export type Verdict = { kind: 'go' } | { kind: 'ask'; why: 'risky' | 'unlabelled' | 'point' | 'enter' | 'drag' } | { kind: 'no'; why: string }
const GO: Verdict = { kind: 'go' }

export interface Judged { step: DesktopStep; element: DesktopElement | null; text: string; bundles: readonly string[] }
export function judge({ step, element, text, bundles }: Judged): Verdict {
  if (element?.enabled === false) return { kind: 'no', why: '这个控件现在是灰的，点不了' }
  const secure = !!element && (/secure/i.test(`${element.role} ${element.subrole}`) || (TEXT_ROLES.has(element.role ?? '') && SECRET_FIELD.test(text)))
  if (step.do === 'scroll') return GO
  // 拖动看不出后果（挪文件、改顺序、拖进废纸篓都是它），一律问
  if (step.do === 'drag') return { kind: 'ask', why: 'drag' }
  if (step.do === 'click') {
    if (!element) return { kind: 'ask', why: 'point' }
    if (TEXT_ROLES.has(element.role ?? '')) return GO
    return clickVerdict(element, text)
  }
  if (step.do === 'fill') {
    if (/^\s*(javascript|data|file|vbscript)\s*:/i.test(step.text)) return { kind: 'no', why: '不能填会执行脚本或打开本机文件的地址' }
    if (secure) return { kind: 'no', why: '这是密码、验证码或卡号一类的格子，不能由 AI 填，请让用户自己填' }
    if (TEXT_ROLES.has(element?.role ?? '')) return GO
    if (element?.role === 'AXPopUpButton') return riskyText(`${text} ${step.text}`) ? { kind: 'ask', why: 'risky' } : GO
    return { kind: 'no', why: '这个控件不是输入框，填不了' }
  }
  // 按键
  const mods = step.keys.filter(k => ['cmd', 'ctrl', 'option', 'shift'].includes(k)).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))
  const main = step.keys.filter(k => !mods.includes(k))
  if (main.length !== 1) return { kind: 'no', why: '一次只能按一个键，可以带修饰键' }
  const key = main[0]
  if (key === 'return' || key === 'space' || key === 'delete') {
    if (!element) return { kind: 'no', why: `按 ${key} 要给 row：得知道按在哪个控件上` }
    if (secure) return { kind: 'no', why: '不能在密码类的格子里按键' }
    const typing = TEXT_ROLES.has(element.role ?? '')
    if (key === 'delete') return typing && !mods.length ? GO : { kind: 'no', why: '删除键只能用在输入框里' }
    if (!typing) return mods.length ? { kind: 'no', why: '不支持这个组合键' } : clickVerdict(element, text)
    if (key === 'space') return mods.length ? { kind: 'no', why: '不支持这个组合键' } : GO
    const chat = bundles.some(b => CHAT_APPS.some(x => x.endsWith('.') ? b.toLowerCase().startsWith(x) : b.toLowerCase() === x))
    // 多行输入框里回车多半是「发出去」；单行的（搜索、地址栏）放行
    return chat || mods.length || element.role === 'AXTextArea' || riskyText(text) ? { kind: 'ask', why: 'enter' } : GO
  }
  const combo = [...mods, key].join('+')
  return (mods.length ? COMBOS.has(combo) : PLAIN_KEYS.has(key)) ? GO : { kind: 'no', why: `不支持按 ${combo}，请让用户自己按` }
}
const ORDER = ['cmd', 'ctrl', 'option', 'shift']

function clickVerdict(e: DesktopElement, text: string): Verdict {
  if (e.subrole === 'AXCloseButton') return { kind: 'ask', why: 'risky' }
  if (e.subrole === 'AXMinimizeButton' || e.subrole === 'AXZoomButton' || e.subrole === 'AXFullScreenButton') return GO
  if (!text) return { kind: 'ask', why: 'unlabelled' }
  return riskyText(text) ? { kind: 'ask', why: 'risky' } : GO
}

// ── 找目标 ───────────────────────────────────────────────────────

const keyOf = (e: DesktopElement): string => [e.role, e.subrole ?? '', e.label ?? '', e.title ?? '', e.description ?? ''].join('\u0001')
/** AI 看到的那一行，在刚刚重看的表里还是不是同一个东西。角色和字都没变、同名的个数也没变才算；拿不准就回 null，让它重看。 */
export function sameElement(row: number, seen: readonly DesktopElement[], now: readonly DesktopElement[]): DesktopElement | null {
  const old = seen.find(e => e.element_index === row)
  if (!old) return null
  const a = seen.filter(e => keyOf(e) === keyOf(old)), b = now.filter(e => keyOf(e) === keyOf(old))
  return a.length === b.length ? b[a.indexOf(old)] ?? null : null
}

/** 坐标落在哪个控件上：取包住它的最小的那个；只落在窗口或大容器上算没找到。 */
export function elementAt(x: number, y: number, all: readonly DesktopElement[]): DesktopElement | null {
  const hit = all.filter(e => { const f = e.screenshot_frame; return f && f.w > 0 && f.h > 0 && x >= f.x && y >= f.y && x < f.x + f.w && y < f.y + f.h })
    .sort((a, b) => a.screenshot_frame!.w * a.screenshot_frame!.h - b.screenshot_frame!.w * b.screenshot_frame!.h)[0]
  return hit && !['AXWindow', 'AXGroup', 'AXWebArea', 'AXScrollArea', 'AXSplitGroup'].includes(hit.role ?? '') ? hit : null
}
