// 工程纪律的规则表：这个项目里「哪类错误、靠什么强制、那道强制现在还绿不绿」。
//
// 0.2.0 起 schema=2：proof 从「AI 写的一段话」换成 check —— 一条能复跑的命令 + 插件**亲自跑出来**的结果。
// 数据文件也跟着换成 rules-v2.json（规矩：schema 演进另开新文件，别在原文件里升号，否则旧版插件读到会拒绝、用户降不回去）。
//
// 这一层是纯数据：不起子进程、不跑命令（那是 server.mjs 的事），这样它能被单测完整覆盖。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export const SCHEMA = 2
export const LEVELS = ['architecture', 'types', 'lint-ci', 'tests', 'docs-only']
// 强制力从高到低：复发时新 level 的下标必须比旧的小（数字越小越严）
const RANK = Object.fromEntries(LEVELS.map((l, i) => [l, i]))
export const LIMITS = { rules: 300, category: 120, location: 200, command: 400, output: 4000 }
/** 只有这一级没有可执行检查——它也正是「拦不住任何东西」的那一级 */
export const LEVEL_WITHOUT_CHECK = 'docs-only'

function fail(message, code) { const e = new Error(message); e.code = code; throw e }

function text(value, max, label, required) {
  if (value === undefined || value === null || value === '') {
    if (required) fail(`${label}不能为空`, 'BAD_INPUT')
    return ''
  }
  if (typeof value !== 'string') fail(`${label}必须是文字`, 'BAD_INPUT')
  const s = value.replace(/[\x00-\x1f\x7f]/g, ' ').trim()
  if (required && !s) fail(`${label}不能为空`, 'BAD_INPUT')
  if (s.length > max) fail(`${label}最多 ${max} 字`, 'BAD_INPUT')
  return s
}

function level(value) {
  if (!LEVELS.includes(value)) fail(`level 只能是 ${LEVELS.join(' / ')}`, 'BAD_INPUT')
  return value
}

const normalize = (category) => category.toLowerCase().replace(/\s+/g, ' ').trim()
export const rank = (lvl) => RANK[lvl]
/** 这次的强制力比上次更高吗（下标越小越严）。复发时必须为真，否则就是「又只写了一遍文档」 */
export const isStronger = (next, prev) => rank(next) < rank(prev)

/** 把插件实跑的结果收成能落盘的形状；AI 填不了这里的任何字段 */
function checkRecord(command, result) {
  if (!result || typeof result !== 'object') fail('缺少检查的实跑结果', 'BAD_INPUT')
  return {
    command: text(command, LIMITS.command, '检查命令', true),
    lastRun: {
      ok: result.ok === true,
      code: typeof result.code === 'number' ? result.code : null,
      ms: typeof result.ms === 'number' ? result.ms : null,
      at: new Date().toISOString(),
      output: String(result.output ?? '').slice(0, LIMITS.output)
    }
  }
}

export function openStore(file) {
  if (!file || !path.isAbsolute(file)) fail('存储位置必须是绝对路径', 'NO_DATA_DIR')

  function read() {
    let raw
    try { raw = fs.readFileSync(file, 'utf8') } catch (e) {
      if (e.code === 'ENOENT') return { schema: SCHEMA, rules: [] }
      throw e
    }
    let data
    try { data = JSON.parse(raw) } catch { fail(`数据文件损坏，没有改动它：${file}`, 'CORRUPT') }
    if (!data || data.schema !== SCHEMA || !Array.isArray(data.rules)) fail(`数据文件版本不认识（schema=${data?.schema}），没有改动它：${file}`, 'CORRUPT')
    return data
  }

  function write(data) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n')
    fs.renameSync(tmp, file)
  }

  return {
    file,
    list({ level: filterLevel = 'all', limit = 50 } = {}) {
      if (filterLevel !== 'all' && !LEVELS.includes(filterLevel)) fail(`level 只能是 all / ${LEVELS.join(' / ')}`, 'BAD_INPUT')
      const n = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), LIMITS.rules) : 50
      const rules = read().rules.filter((x) => filterLevel === 'all' || x.level === filterLevel)
      return { total: rules.length, rules: rules.slice(0, n) }
    },

    /** 登记一条规则。checkCommand + checkResult 由调用方（server）实跑后给进来；
     *  docs-only 没有可执行检查，其余四级必须带，而且实跑必须是通过的——
     *  跑红的不许写进文件，否则规则表又变回一张纸。 */
    log({ category, level: lvl, location, checkCommand, checkResult } = {}) {
      const data = read()
      const key = normalize(text(category, LIMITS.category, '错误类别', true))
      const lv = level(lvl)
      const loc = text(location, LIMITS.location, '位置', true)
      let check = null
      if (lv !== LEVEL_WITHOUT_CHECK) {
        check = checkRecord(checkCommand, checkResult)
        if (!check.lastRun.ok) fail('这条检查刚才没跑通，不登记——先让它绿了再来', 'CHECK_RED')
      }
      if (data.rules.length >= LIMITS.rules && !data.rules.some((x) => x.key === key)) fail(`最多记 ${LIMITS.rules} 类，先在面板里删掉一些`, 'FULL')
      const now = new Date().toISOString()
      const existing = data.rules.find((x) => x.key === key)
      if (existing) {
        const previousLevel = existing.level
        existing.count += 1
        existing.level = lv
        existing.location = loc
        existing.check = check
        existing.updatedAt = now
        write(data)
        return { rule: existing, previousLevel, escalated: isStronger(lv, previousLevel) }
      }
      const rule = { id: crypto.randomUUID(), key, category: category.trim(), count: 1, level: lv, location: loc, check, createdAt: now, updatedAt: now }
      data.rules.unshift(rule)
      write(data)
      return { rule, previousLevel: null, escalated: null }
    },

    /** 重跑之后把结果写回（rigor_recheck 用）。只动 lastRun，不动规则本身 */
    recordRun(id, result) {
      const data = read()
      const rule = data.rules.find((x) => x.id === id)
      if (!rule) fail('没有这条（可能已被删除）', 'NOT_FOUND')
      if (!rule.check) fail('这条是 docs-only，没有可跑的检查', 'NO_CHECK')
      rule.check.lastRun = checkRecord(rule.check.command, result).lastRun
      write(data)
      return rule
    },

    remove(id) {
      const data = read()
      if (!data.rules.some((x) => x.id === id)) fail('没有这条（可能已被删除）', 'NOT_FOUND')
      data.rules = data.rules.filter((x) => x.id !== id)
      write(data)
      return { removed: id }
    }
  }
}
