// 「导出工作记录」（关闭房间前，房主在确认框里点；D82：关闭 = 删账本，所以导出必须在关闭之前完成）。
// 纯函数：把房主账本里的全部任务渲染成一份 Markdown（说明 / 引用 / 交付成果 / 时间线 / 验收与关闭记录）。文案全部走词典（t 注入，zh / en 各一份），本文件没有写死的界面文字。
// 仍在进行的任务按「房间关闭」记（导出的是房间结束时的样子，和参与者本机看到的一致，D11）；撤回过的内容只留占位，不输出任何残留原文。
import { CLOSE_REASONS, isResolved, isTerminal, needOf, pendingOf, type Task, type TaskEntry, type TaskRef, type TaskDeliveryGit } from '../../shared/roomTasks.ts'
import type { Lang, T } from '../../shared/i18n/index.ts'
import { inferClosedLocally } from './tasksCore.ts'
import { formatDueAbs } from '../../shared/taskDue.ts'

// tasks must already come from the caller’s taskViewFor view; rendering cannot restore hidden fields.
export interface ExportOpts { roomName: string; exportedAt: number; lang: Lang; t: T; tasks: readonly Task[]; /** 读不出来的记录条数（坏行），>0 时文档头会提示 */ skipped?: number; /** 只给测试注入时区；缺省 = 本机时区（截止时间写本地时间 + 时区缩写） */ tz?: string }

export type WriteFailReason = 'no-space' | 'read-only' | 'no-permission' | 'other'
/** 写文件失败按 e.code 归类；界面只拿到归类码，OS 原文 / 本机路径不外传 */
export function classifyWriteError(e: unknown): WriteFailReason {
  const code = (e as { code?: unknown } | null)?.code
  if (code === 'ENOSPC') return 'no-space'
  if (code === 'EROFS') return 'read-only'
  if (code === 'EACCES' || code === 'EPERM') return 'no-permission'
  return 'other'
}

export type ExportResult =
  | { ok: true; path: string; count: number }
  | { ok: false; error: 'bad-args' | 'no-room' | 'not-host' | 'store-error' | 'canceled' | 'write-failed'; reason?: WriteFailReason }
export interface ExportDeps {
  isHost(): boolean
  tasksAll(): { ok: true; roomName: string; tasks: readonly Task[]; skipped: number } | { ok: false; error: 'bad-args' | 'no-room' | 'store-error' }
  /** 渲染 + 弹保存对话框；返回用户选的路径，取消返回 null */
  render(all: { roomName: string; tasks: readonly Task[]; skipped: number }): string
  pick(roomName: string): Promise<string | null>
  write(path: string, md: string): Promise<void>
  log(m: string): void
}
/** room:tasksExport 的流程：只有房主；任何一步抛异常都归 write-failed + 归类码（不 reject，不外传 OS 原文 / 路径） */
export async function runWorkRecordExport(d: ExportDeps): Promise<ExportResult> {
  if (!d.isHost()) return { ok: false, error: 'not-host' }
  const all = d.tasksAll()
  if (!all.ok) return all
  try {
    const md = d.render(all)
    const p = await d.pick(all.roomName)
    if (p === null) return { ok: false, error: 'canceled' }
    await d.write(p, md)
    return { ok: true, path: p, count: all.tasks.length }
  } catch (e) {
    const reason = classifyWriteError(e)
    d.log(`[room] 导出工作记录失败：${(e as { code?: unknown } | null)?.code ?? 'unknown'} → ${reason}`)
    return { ok: false, error: 'write-failed', reason }
  }
}

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i
/** 默认保存文件名：<房间名>-<tag>-<本地日期>.md；去掉路径非法字符 / 首尾的点和空格 / Windows 保留名 */
export function exportFileName(roomName: string, tag: string, date: Date): string {
  let n = roomName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '')
  if (n === '' || RESERVED.test(n.split('.')[0])) n = '_' + n
  const pad = (x: number): string => String(x).padStart(2, '0')
  return `${n}-${tag}-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}.md`
}

/** 用户文字进 Markdown 前转义：< 不能起 HTML（<details> / <!-- 会吞后文），[ ] 不能拼成链接（[x](javascript:…)） */
const esc = (s: string): string => s.replace(/</g, '&lt;').replace(/\[/g, '\\[').replace(/\]/g, '\\]')
const oneLine = (s: string): string => esc(s.replace(/\s*[\r\n]+\s*/g, ' '))

const stamp = (at: number, lang: Lang): string =>
  new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(at))

/** 把多行正文做成引用块，免得用户文字里的「# 标题」「- 列表」撑乱整份文档 */
const quote = (s: string): string => esc(s).split('\n').map((l) => `> ${l}`).join('\n')

export function renderWorkRecord(o: ExportOpts): string {
  const { t, lang } = o
  const tasks = inferClosedLocally([...o.tasks], o.exportedAt).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
  const done = tasks.filter((x) => x.state === 'done').length
  const refLine = (r: TaskRef): string => (r.kind === 'link' ? `- ${esc(r.url)}` : `- ${t('teamTasks.export.cardRef', { id: oneLine(r.cardId) })}`)
  const who = (e: TaskEntry): string => (e.by === 'system' ? t('teamTasks.system') : e.byName || t('teamTasks.someone'))
  const why = (k: Task): string => (k.closeReason && CLOSE_REASONS.includes(k.closeReason) ? t(`teamTasks.close.${k.closeReason}` as 'teamTasks.close.cancelled') : '')
  const lines: string[] = [
    `# ${t('teamTasks.export.title', { room: oneLine(o.roomName) })}`, '',
    t('teamTasks.export.intro', { when: stamp(o.exportedAt, lang) }), '',
    t('teamTasks.export.counts', { n: String(tasks.length), done: String(done), closed: String(tasks.length - done) }), ''
  ]
  if (o.skipped && o.skipped > 0) lines.push(t('teamTasks.export.skipped', { n: String(o.skipped) }), '')
  for (const k of tasks) {
    lines.push(`## ${oneLine(k.title)}`, '')
    lines.push(`- ${t('teamTasks.export.meta', { state: t(`teamTasks.state.${k.state}` as 'teamTasks.state.todo'), from: oneLine(k.assignerName), to: oneLine(k.assigneeName) })}`)
    if (k.state === 'closed' && why(k)) lines.push(`- ${t('teamTasks.export.closedWhy', { why: why(k) })}`)
    if (k.due) lines.push(`- ${t('teamTasks.export.due', { date: formatDueAbs(k.due, lang, o.tz) ?? oneLine(k.due) })}`)
    if (k.round >= 1) lines.push(`- ${t('teamTasks.export.round', { n: String(k.round) })}`)
    if (k.project && !k.briefRedacted) {
      lines.push(`- ${t('teamTasks.export.project', { name: oneLine(k.project.name), remote: oneLine(k.project.remote) })}`)
      if (k.project.branch) lines.push(`- ${t('teamTasks.export.branch', { value: oneLine(k.project.branch) })}`)
    }
    lines.push('', `### ${t('teamTasks.export.brief')}`, '')
    lines.push(k.briefRedacted ? t('teamTasks.tl.redacted') : k.brief ? quote(k.brief) : t('teamTasks.export.empty'), '')
    if (k.refs.length && !k.briefRedacted) lines.push(`### ${t('teamTasks.export.refs')}`, '', ...k.refs.map(refLine), '')
    if (k.delivery) {
      lines.push(`### ${t('teamTasks.export.delivery')}${k.delivery.round > 1 ? ` · ${t('teamTasks.mark.round', { n: String(k.delivery.round) })}` : ''}`, '')
      lines.push(k.delivery.redacted ? t('teamTasks.tl.redacted') : quote(k.delivery.summary), '')
      if (!k.delivery.redacted) lines.push(...gitLines(k.delivery.git))
      if (!k.delivery.redacted && k.delivery.refs.length) lines.push(...k.delivery.refs.map(refLine), '')
    }
    lines.push(`### ${t('teamTasks.export.timeline')}`, '')
    const indent = (s: string): string => s.split('\n').map((l) => `  ${l}`).join('\n')
    for (const e of k.entries) {
      const head = `- ${stamp(e.at, lang)} · `
      if (e.kind === 'comment') {
        lines.push(head + t('teamTasks.export.comment', { name: who(e) }) + (e.ask ? ` [${t('teamTasks.mark.ask')}]` : ''))
        lines.push(e.withdrawn ? `  ${t('teamTasks.tl.withdrawn')}` : e.redacted ? `  ${t('teamTasks.tl.redacted')}` : indent(quote(e.text ?? '')))
        if (!e.withdrawn && !e.redacted) {
          const on = anchorLine(k, e)
          if (on) lines.push(`  ↳ ${on}`)
          lines.push(`  ${confirmLine(k, e)}`)
        }
        lines.push(`  ${sourceLine(e)}`)
        if (e.batch) lines.push(`  ${t('teamTasks.export.batch', { i: String(e.batch.i + 1), n: String(e.batch.n), id: oneLine(e.batch.id) })}`)
        continue
      }
      const line = e.kind === 'assign' ? t('teamTasks.tl.assign', { name: who(e), to: oneLine(k.assigneeName) })
        : e.kind === 'deliver' ? t('teamTasks.tl.deliver', { name: who(e), n: String(e.round ?? 1) })
          // 条目记的是「被退回的那一轮」，词条说「进入第 n 轮」，所以显示 round + 1
          : e.kind === 'reject' ? t('teamTasks.tl.reject', { name: who(e), n: String((e.round ?? 1) + 1) })
            : e.kind === 'auto-close' ? t('teamTasks.tl.auto-close', { why: why(k) })
              : t(`teamTasks.tl.${e.kind}` as 'teamTasks.tl.start', { name: who(e) })
      lines.push(head + line)
      // 与界面时间线（TaskDetail 回执类条目）一致：交付条目也带摘要与链接——「交付成果」一节只有最新一轮，
      // 被退回的前几轮只在时间线里留得住（真应用验收 20 抓到：导出里看不到第 1、2 轮交付了什么）
      if (e.kind === 'assign' || e.kind === 'auto-close') continue
      if (e.redacted) lines.push(`  ${t('teamTasks.tl.redacted')}`)
      else {
        if (e.text) lines.push(indent(quote(e.text)))
        if (e.kind === 'deliver') lines.push(...gitLines(e.git).map((line) => `  ${line}`))
        if (e.kind === 'deliver' && e.refs?.length) lines.push(...e.refs.map((r) => `  ${refLine(r)}`))
      }
      if (e.kind === 'accept' || e.kind === 'reject') lines.push(`  ${sourceLine(e)}`)
    }
    lines.push('')
  }
  function sourceLine(e: TaskEntry): string {
    return t(e.via === 'agent' ? 'teamTasks.export.sourceAgent' : 'teamTasks.export.sourceUnmarked')
  }
  function gitLines(git?: TaskDeliveryGit): string[] {
    return [
      ...(git?.branch ? [`- ${t('teamTasks.export.branch', { value: oneLine(git.branch) })}`] : []),
      ...(git?.commit ? [`- ${t('teamTasks.export.commit', { value: oneLine(git.commit) })}`] : [])
    ]
  }
  /** 2a：评论针对什么（锚点）。整体不写；引文一律单行转义；被撤回的只写一句、不留原文 */
  function anchorLine(k: Task, e: TaskEntry): string | null {
    const a = e.anchor
    if (!a || a.kind === 'whole') return null
    if (a.kind === 'item') {
      if (a.target === 'entry') return t('teamTasks.export.anchor.entry', { n: a.entry })
      if (a.gone) return t('teamTasks.export.anchor.gone')
      return t(a.target === 'brief-ref' ? 'teamTasks.export.anchor.briefRef' : 'teamTasks.export.anchor.deliveryRef', { n: String(a.index + 1), ...(a.target === 'delivery-ref' ? { round: String(a.round ?? k.round) } : {}) })
    }
    if (a.gone || a.hidden) return t('teamTasks.export.anchor.gone')
    return a.field === 'brief'
      ? t('teamTasks.export.anchor.brief', { quote: oneLine(a.quote) })
      : t('teamTasks.export.anchor.delivery', { n: String(a.round ?? k.round), quote: oneLine(a.quote) })
  }
  /** 2a：已解决（谁确认）/ 待确认 n/m · 还差谁。名字取任务里快照的显示名 */
  function confirmLine(k: Task, e: TaskEntry): string {
    const nameOf = (id: string): string => oneLine(e.confirm?.by.find((c) => c.id === id)?.name
      || (id === k.assignee ? k.assigneeName : id === k.assigner ? k.assignerName : id === e.by ? e.byName : '') || t('teamTasks.someone'))
    const sep = t('teamTasks.export.sep')
    const need = needOf(k, e)
    if (isResolved(k, e)) {
      const by = need.filter((id) => e.confirm?.by.some((c) => c.id === id))
      const waived = need.filter((id) => !by.includes(id))
      return by.length
        ? t('teamTasks.export.resolved', { names: by.map(nameOf).join(sep) }) + (waived.length ? t('teamTasks.export.waivedNote', { names: waived.map(nameOf).join(sep) }) : '')
        : t('teamTasks.export.resolvedWaived', { names: waived.map(nameOf).join(sep) })
    }
    const left = pendingOf(k, e)
    if (isTerminal(k.state)) return t('teamTasks.export.unresolvedEnded')
    return t('teamTasks.export.pending', { n: String(need.length - left.length), m: String(need.length), names: left.map(nameOf).join(sep) })
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n'
}
