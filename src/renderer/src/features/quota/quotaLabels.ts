// 额度窗口的文字标签：窗口名、「N 分钟前采到」、「还有多久重置」。
//
// 从 QuotaBar.tsx 里提出来的纯函数（行为一字未改）—— 披露面板和 aria-label 都要用，
// 埋在组件里既没法共用也没法单测。shared/quota.ts 里同名的那三个只有中文。
import type { T } from '../../../../shared/i18n/index.ts'

export function windowLabel(tr: T, minutes?: number): string {
  if (!minutes) return tr('shell.quota.win.current')
  if (minutes <= 60) return tr('shell.quota.win.minutes', { n: minutes })
  if (minutes < 1440) return tr('shell.quota.win.hours', { n: Math.round(minutes / 60) })
  const days = Math.round(minutes / 1440)
  return days === 7 ? tr('shell.quota.win.week') : tr('shell.quota.win.days', { n: days })
}

export function agoLabel(tr: T, updatedAt: number, now: number): string {
  const s = Math.max(0, Math.round((now - updatedAt) / 1000))
  if (s < 60) return tr('shell.quota.ago.now')
  const m = Math.round(s / 60)
  if (m < 60) return tr('shell.quota.ago.min', { n: m })
  const h = Math.round(m / 60)
  if (h < 24) return tr('shell.quota.ago.hour', { n: h })
  return tr('shell.quota.ago.day', { n: Math.round(h / 24) })
}

export function untilReset(tr: T, resetsAt: number | undefined, now: number): string | null {
  if (typeof resetsAt !== 'number' || !Number.isFinite(resetsAt)) return null
  const ms = resetsAt * 1000 - now
  if (ms <= 0) return null
  const min = Math.floor(ms / 60000)
  if (min < 1) return tr('shell.quota.until.lt1')
  if (min < 60) return tr('shell.quota.until.min', { m: min })
  const h = Math.floor(min / 60)
  const m = min % 60
  if (h < 24) return m ? tr('shell.quota.until.hm', { h, m }) : tr('shell.quota.until.h', { h })
  const d = Math.floor(h / 24)
  return tr('shell.quota.until.dh', { d, h: h % 24 })
}
