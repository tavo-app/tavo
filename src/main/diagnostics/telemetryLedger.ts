// Only main writes these fixed userData files (Electron's single-instance lock). No IPC,
// project paths, identifier, history of dates, or network dependency.
import fs from 'node:fs'
import { join } from 'node:path'
import { readJsonFile, writeFileAtomic } from '../atomicFile.ts'

const DAY = 86_400_000
const UTC8 = 8 * 3_600_000
type Age = { days: number; last: string; first?: string } // first only in the pre-fl format
type Book = { first: string; day: string; week: string; month: string }
type Flag = 'fl' | 'nd' | 'nw' | 'nm' | 'nu' | 'r1' | 'r7' | 'r30' | 'own'
type Fields = Partial<Record<Flag, '1'>> & { age?: string }

const iso = (n: number): string => new Date(n * DAY).toISOString().slice(0, 10)
const ordinal = (s: string): number => Date.parse(s + 'T00:00:00Z') / DAY
export function validDate(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const n = ordinal(v)
  return Number.isInteger(n) && iso(n) === v
}
function periods(n: number) {
  const day = iso(n)
  // Epoch day zero was a Thursday (Monday = 0).
  return { day, week: iso(n - ((n + 3) % 7 + 7) % 7), month: day.slice(0, 7) }
}
function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
function isAge(v: unknown): v is Age {
  return record(v) && typeof v.days === 'number' && Number.isSafeInteger(v.days) && v.days > 0
    && validDate(v.last) && (v.first === undefined || validDate(v.first))
}
function isBook(v: unknown): v is Book {
  if (!record(v) || Object.keys(v).length !== 4 || !validDate(v.first) || !validDate(v.day)) return false
  const expected = periods(ordinal(v.day))
  return v.week === expected.week && v.month === expected.month
}
export function readBook<T>(file: string, valid: (v: unknown) => v is T): T | undefined {
  // Telemetry may give up, not wait on a pipe, follow a symlink or parse unbounded input.
  const result = readJsonFile(file, valid, { tries: 1, read(path) {
    const info = fs.lstatSync(path)
    if (!info.isFile() || info.size > 4096) throw new Error('invalid local book')
    return fs.readFileSync(path, 'utf8')
  } })
  if (result.state === 'bad') throw new Error('unreadable local book')
  return result.state === 'ok' ? result.value : undefined // only ENOENT means absent
}
/** UTC+8 的今天 */
export const today = (now: number): string => iso(Math.floor((now + UTC8) / DAY))
/** 本机账本里的首个使用日；没有账本或读不出来就是 null */
export function firstUsedDay(userData: string): string | null {
  try {
    return readBook(join(userData, 'telemetry-dedup.json'), isBook)?.first ?? readBook(join(userData, 'telemetry-age.json'), isAge)?.first ?? null
  } catch { return null }
}
function ageBucket(days: number): string {
  if (days <= 1) return 'd1'
  if (days <= 3) return 'd2_3'
  if (days <= 7) return 'd4_7'
  return days <= 30 ? 'd8_30' : 'd30p'
}

/** Called synchronously for each opted-in app request, before net.request, including quit.
 * Dates and counts stay here. Only the coarse bucket and affirmative string flags leave. */
export function telemetryFields(userData: string, now: number): Fields {
  const fields: Fields = {}
  if (fs.existsSync(join(userData, 'telemetry-owner'))) fields.own = '1'
  try {
    const n = Math.floor((now + UTC8) / DAY)
    const { day, week, month } = periods(n)
    const agePath = join(userData, 'telemetry-age.json')
    const dedupPath = join(userData, 'telemetry-dedup.json')
    const age = readBook(agePath, isAge)
    const advanced = !age || day > age.last
    const days = (age?.days ?? 0) + (advanced ? 1 : 0)
    const active = { days, last: advanced ? day : age.last }
    fields.age = ageBucket(days)
    // Do not consume a legacy first until the dedup book itself has been committed.
    if (advanced) writeFileAtomic(agePath, JSON.stringify(age?.first ? { ...active, first: age.first } : active))

    const prior = readBook(dedupPath, isBook)
    const first = prior?.first ?? age?.first ?? day
    const flags: Fields = { fl: '1' }
    if (!prior && !age?.first) flags.nu = '1'
    if (!prior || week > prior.week) flags.nw = '1'
    if (!prior || month > prior.month) flags.nm = '1'
    const newDay = !prior || day > prior.day
    if (newDay) {
      flags.nd = '1'
      const elapsed = n - ordinal(first)
      if (elapsed === 1) flags.r1 = '1'
      else if (elapsed === 7) flags.r7 = '1'
      else if (elapsed === 30) flags.r30 = '1'
    }
    // Even a repeat heartbeat must have a writable book. Never move calendar marks
    // backwards on a clock correction or expose flags before fsync + atomic rename.
    writeFileAtomic(dedupPath, JSON.stringify(newDay ? { first, day, week, month } : prior))
    if (age?.first) writeFileAtomic(agePath, JSON.stringify(active))
    return { ...fields, ...flags }
  } catch {
    // No fl at all -> dashboard's IP estimate. own is independent of disk writes.
    return fields
  }
}
