// 验收专用：手机接口（POST /api）的「慢回 / 断线」注入（2026-10-24 手机端载入状态）。
//
// 手机网页和 iOS App 都要验「第一次回包之前只摆等待态 / 8 秒没回应给重试 / 拉新失败时顶上说内容是几分钟前的」，
// 这些只有让电脑真的慢回、真的断开才看得到。两个客户端走同一个电脑，所以注入放在电脑这一侧，一处就都盖到了。
//
// **只在验收实例里生效**：`EAS_VERIFY=1` + 未打包 + 设了 `EAS_VERIFY_PHONE_FAULT`（一个文件路径）。三样缺一样就是 null，
// 正式包里永远不读这个文件。文件内容是 JSON，每个请求现读一次（验收脚本 / UI 测试随时改）：
//   { "delayMs": 9000 }                         所有动作晚 9 秒再处理
//   { "delayMs": 4000, "actions": ["projects"] } 只有 projects 晚 4 秒
//   { "fail": true, "actions": ["status"] }     status 直接断开连接（手机那头 = 请求没到电脑，即「连不上」）
//   { "delayMs": 9000, "fail": true }           先挂 9 秒再断开（「卡住的老请求比重试晚回来、还是失败」，验回包乱序，2026-10-25）
//   { "status": 403, "actions": ["quota"] }  直接回这个状态码（模拟「老电脑不认这个动作」，2026-10-29 额度验收）
//   { "delayMs": 4000, "actions": ["chat"], "once": true }  只对下一个匹配的请求生效，用掉就删文件（「整份慢、之后的增量快」）
//   { "replyDelayMs": 3000, "actions": ["chat"], "once": true }  **马上处理**（副作用当场发生，如取走 returned），回包晚 3 秒才发
//                                                    （「电脑先处理了整份、回包却比后发的增量晚到」，2026-10-25 复审 N1）
// 文件不在 / 读不出 / 不是对象 = 不注入。
import fs from 'fs'

export type PhoneFault = { delayMs: number; fail: boolean; once: boolean; replyDelayMs: number; status?: number }

/** 这个请求要不要注入、注入什么。纯函数（读文件那一步由 read 给），有单测 */
export function faultFor(
  action: string,
  opts: { verify: boolean; packaged: boolean; file: string | undefined; read: (f: string) => string }
): PhoneFault | null {
  if (!opts.verify || opts.packaged || !opts.file) return null
  let j: unknown
  try { j = JSON.parse(opts.read(opts.file)) } catch { return null }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null
  const o = j as { delayMs?: unknown; fail?: unknown; actions?: unknown; once?: unknown; replyDelayMs?: unknown; status?: unknown }
  if (Array.isArray(o.actions) && !o.actions.includes(action)) return null
  const ms = (v: unknown): number => (typeof v === 'number' && v > 0 ? Math.min(v, 60_000) : 0)
  const delayMs = ms(o.delayMs), replyDelayMs = ms(o.replyDelayMs)
  const fail = o.fail === true
  const status = typeof o.status === 'number' && o.status >= 400 && o.status <= 599 ? Math.floor(o.status) : 0
  return delayMs || fail || replyDelayMs || status ? { delayMs, fail, once: o.once === true, replyDelayMs, ...(status ? { status } : {}) } : null
}

/** server.ts 用：从环境读开关，从请求体读动作名。once 的那一份用掉就删文件 */
export function phoneFault(body: string, packaged: boolean): PhoneFault | null {
  const file = process.env.EAS_VERIFY_PHONE_FAULT
  if (!file || process.env.EAS_VERIFY !== '1' || packaged) return null
  let action = ''
  try { const j = JSON.parse(body || '{}') as { action?: unknown }; action = typeof j.action === 'string' ? j.action : '' } catch { /* 坏 JSON 交给 handle 回 400 */ }
  const f = faultFor(action, { verify: true, packaged, file, read: (p) => fs.readFileSync(p, 'utf8') })
  if (f?.once) { try { fs.rmSync(file, { force: true }) } catch { /* 删不掉就下一次再用一次 */ } }
  return f
}
