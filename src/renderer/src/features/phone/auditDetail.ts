// 手机留痕的一行怎么显示（发版前审查 2026-10-19）：连接码配对（pair-pake）、设置 / 清除连接码（pin-set / pin-clear）这几类，主进程记的是英文码
// （started / paired / locked / finish-bad-confirm / ticket-xxx / set+signout-all / cleared …），界面按码换成中英词条；认不出的码原样带在括号里。
// 局域网口自动开关（lan）、配对码被别的来源重复认领（pair 的 claimed）也是主进程记码、这里换词条（2026-11-27）。
// 其余动作的明细主进程已经按界面语言写好（audit.describe 走 tm），原样显示。纯函数，node --test 直接测。
import type { I18nKey, T } from '../../../../shared/i18n/index.ts'

const PAKE: Record<string, I18nKey> = {
  started: 'shell.phone.audit.pinStarted',
  paired: 'shell.phone.audit.pinPaired',
  locked: 'shell.phone.audit.pinLocked',
  // 码不对时手机自己校验 confirmV 就停了、不会发 finish（接口契约）；走到 finish-bad-confirm 说明手机算出的确认值对不上，同样是码不对
  'finish-bad-confirm': 'shell.phone.audit.pinWrong',
  // 这两种和码对不对无关：claim 对不上（这一单被新请求顶掉）、shareP 格式不对
  'finish-bad-claim': 'shell.phone.audit.pinBadRequest',
  'bad-share': 'shell.phone.audit.pinBadRequest',
  'finish-gone': 'shell.phone.audit.pinExpired',
  'store-failed': 'shell.phone.audit.pinStoreFailed',
  disabled: 'shell.phone.audit.pinDisabled',
  'rate-limited': 'shell.phone.audit.pinRateLimited',
  unset: 'shell.phone.audit.pinUnset'
}
const PIN_SET: Record<string, I18nKey> = {
  set: 'shell.phone.audit.pinSet',
  'set+signout-all': 'shell.phone.audit.pinSetSignOut'
}
const PIN_CLEAR: Record<string, I18nKey> = {
  cleared: 'shell.phone.audit.pinCleared'
}

/** 局域网口自动开关（2026-11-27，main/phone/index.ts 的 followLan）：明细是 `open|<原因>|<地址>` / `close|gone|<地址>` */
const LAN: Record<string, I18nKey> = {
  'open|phone': 'shell.phone.audit.lanOpenPhone',
  'open|panel': 'shell.phone.audit.lanOpenPanel',
  'open|returned': 'shell.phone.audit.lanOpenReturned',
  'open|start': 'shell.phone.audit.lanOpenStart',
  'close|gone': 'shell.phone.audit.lanClose'
}

/** 扫码 / 手输配对码（局域网那条，main/phone/server.ts 的 `/pair`）。只收了 2026-11-27 新增的这一个码：
 *  它说的是「有别的设备想顶掉正在进行的配对」，得让人看得懂；同一类里原有的码（claim / bad-code / locked）照旧原样显示 */
const PAIR: Record<string, I18nKey> = {
  claimed: 'shell.phone.audit.pairClaimed'
}

export function auditDetail(a: { action: string; detail: string }, tr: T): string {
  if (a.action === 'pair') {
    const key = PAIR[a.detail]
    return key ? tr(key) : a.detail
  }
  if (a.action === 'lan') {
    const [verb, why, addr, ...rest] = a.detail.split('|')
    const key = rest.length === 0 && addr ? LAN[`${verb}|${why}`] : undefined
    return key ? tr(key, { addr }) : a.detail
  }
  if (a.action === 'pair-pake') {
    const key = PAKE[a.detail] ?? (a.detail.startsWith('ticket-') ? 'shell.phone.audit.pinTicket' : undefined)
    return key ? tr(key) : tr('shell.phone.audit.pinOther', { code: a.detail })
  }
  const key = a.action === 'pin-set' ? PIN_SET[a.detail] : a.action === 'pin-clear' ? PIN_CLEAR[a.detail] : undefined
  return key ? tr(key) : a.detail
}
