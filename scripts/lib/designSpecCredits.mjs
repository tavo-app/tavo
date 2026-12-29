// 设计选型台「开源规范页」的页头 ↔ 许可原文：读取、核对、汇总（2026-10-05，发版前审查第 4、5 条）。
//
// 背景：设计选型台里有一批开源设计系统（design-systems.json 里带 origin 的那些），它们的 token 随应用分发。
// 每张规范页（src/renderer/public/design-specs/<slug>.html）自带两样东西：
//   · 页头 <p class="src">：Source 名称 + 地址 / npm 包 · License 标识 · Copyright 署名
//   · 页尾 <h2>License</h2><pre>：上游随包的许可原文
// 2026-10-04 的 arco-mobile 页头写 ISC、正文附的却是 MIT 原文，没有任何东西发现 —— 这里就是补那道核对。
//
// 两处用到：
//   · scripts/gen-third-party-notices.mjs —— 构建时把「名称 / 地址 / 许可 / 署名」汇总进第三方许可清单；
//     页头缺字段或页头与正文对不上就退出 1（出一份不全或自相矛盾的声明，比构建失败更糟）
//   · src/renderer/src/features/dict/designSpecLicense.test.mjs —— 全库核对 + 本模块自己的单元测试
//
// 纯函数 + 只读文件系统，不依赖 electron / TS，node 直接 import。
import fs from 'node:fs'
import path from 'node:path'

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'" }
export const decodeHtml = (s) => s.replace(/&(?:amp|lt|gt|quot|#39|#x27);/g, (m) => ENTITIES[m])
/** 比较用的规整：解码实体、小写、折叠空白 */
export const squash = (s) => decodeHtml(s).toLowerCase().replace(/\s+/g, ' ').trim()

/** 能识别的许可标识（页头写法 → 规范标识）。新增许可先核对原文，再在这里和 detectLicenses 里各加一条 */
const ID_ALIASES = {
  mit: 'MIT',
  isc: 'ISC',
  'apache-2.0': 'Apache-2.0',
  'apache 2.0': 'Apache-2.0',
  'apache license 2.0': 'Apache-2.0',
  'apache license, version 2.0': 'Apache-2.0',
  'bsd-2-clause': 'BSD-2-Clause',
  'bsd-3-clause': 'BSD-3-Clause',
  bsd: 'BSD' // 没写几条款：正文是 2 条款或 3 条款都算对得上
}
export const RECOGNIZED_LICENSES = ['MIT', 'ISC', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'BSD']

/** 页头写的许可标识 → 规范标识；认不出返回 null */
export function normalizeLicenseId(raw) {
  return ID_ALIASES[String(raw ?? '').trim().toLowerCase()] ?? null
}

/** 从正文识别出附的是哪些许可（靠各许可原文里固定的授权句，不靠「MIT License」这种标题——标题随便谁都能写）。
 *  一份正文可能同时含好几种（WeUI 的文件里列了第三方组件的 ISC / Apache 原文），所以返回数组。 */
export function detectLicenses(text) {
  const t = squash(text)
  const found = new Set()
  if (t.includes('permission is hereby granted, free of charge, to any person obtaining a copy')) found.add('MIT')
  if (t.includes('permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted')) found.add('ISC')
  if (/apache license,? version 2\.0/.test(t)) found.add('Apache-2.0')
  if (t.includes('redistribution and use in source and binary forms, with or without modification, are permitted provided that')) {
    found.add(t.includes('neither the name of') ? 'BSD-3-Clause' : 'BSD-2-Clause')
  }
  return [...found]
}

/** 页头声明的标识 与 正文识别出的集合 是否对得上 */
export function licenseMatches(headerId, detected) {
  if (headerId === 'BSD') return detected.some((d) => d.startsWith('BSD-'))
  return detected.includes(headerId)
}

/**
 * 读一张规范页。返回：
 *   header   { name, url, npm, license, copyright }（取不到的字段是空串）
 *   licenseId 页头许可标识的规范写法（认不出为 null）
 *   body     正文里 License 段的纯文本（没有则空串）
 *   detected 正文识别出的许可标识数组
 *   problems [{ code, message }]，空数组 = 页头完整且与正文一致
 */
export function parseSpecPage(html) {
  const problems = []
  const add = (code, message) => problems.push({ code, message })
  const header = { name: '', url: '', npm: '', license: '', copyright: '' }

  const src = html.match(/<p class="src">([\s\S]*?)<\/p>/)
  if (!src) add('no-header', '没有页头 <p class="src">')
  else {
    const [line1 = '', line2 = ''] = src[1].split(/<br\s*\/?>/i)
    const nm = line1.match(/Source:\s*([\s\S]+?)\s+—\s+<a href="([^"]+)"/)
    if (nm) { header.name = decodeHtml(nm[1].trim()); header.url = decodeHtml(nm[2].trim()) }
    const npm = line2.match(/^\s*npm:\s*([\s\S]*?)\s+·\s+License:/)
    if (npm) header.npm = decodeHtml(npm[1].trim())
    const lic = line2.match(/License:\s*(.+?)(?:\s+·\s+|\s*$)/)
    if (lic) header.license = decodeHtml(lic[1].trim())
    const cr = line2.match(/(Copyright[\s\S]*?)\s*$/)
    if (cr) header.copyright = decodeHtml(cr[1].trim())
    if (!header.name) add('no-name', '页头没有系统名（Source: <名称> — <链接>）')
    if (!header.url) add('no-url', '页头没有上游地址')
    if (!header.license) add('no-license', '页头没有许可标识（License: <标识>）')
    if (!header.copyright) add('no-copyright', '页头没有版权署名（Copyright …）')
  }

  const licenseId = header.license ? normalizeLicenseId(header.license) : null
  if (header.license && !licenseId) add('unknown-license', `页头许可标识「${header.license}」不在可识别名单 ${RECOGNIZED_LICENSES.join(' / ')} 里：先核对上游原文，再到 designSpecCredits.mjs 的 ID_ALIASES 与 detectLicenses 里加识别`)

  const bodyM = html.match(/<h2>License<\/h2>\s*<pre>([\s\S]*?)<\/pre>/)
  const body = bodyM ? decodeHtml(bodyM[1]).trim() : ''
  if (!body) add('no-body', '没有 <h2>License</h2><pre> 许可原文段')
  const detected = body ? detectLicenses(body) : []

  if (body && licenseId) {
    if (!licenseMatches(licenseId, detected)) {
      add('body-mismatch', `页头写 ${header.license}，正文附的许可原文却是 ${detected.length ? detected.join(' / ') : '认不出的内容'}`)
    }
  }
  // 署名核对只对 MIT / ISC / BSD 做：这三种的许可原文第一行就是「Copyright … 持有人」，页头署名必须能在正文里找到。
  // Apache-2.0 的标准原文只有末尾附录里的 [yyyy] [name of copyright owner] 占位符，持有人写在各文件的头注释里，
  // 不在 LICENSE 里（2026-10-05 实测 Adobe Spectrum / Blueprint / Material 3 共 6 页如此），在这里要求会天天误报。
  if (body && header.copyright && licenseId && !licenseId.startsWith('Apache') && !squash(body).includes(squash(header.copyright).replace(/\.$/, ''))) {
    add('copyright-not-in-body', `页头署名「${header.copyright}」在正文许可原文里找不到`)
  }
  return { header, licenseId, body, detected, problems }
}

/** 一张页是不是「开源规范页」：有 Source 页头或 License 段，任一即是（缺哪样由 problems 报，不能因为缺了就当它不是开源页） */
export const isOpenSpecPage = (html) => /<p class="src">/.test(html) || /<h2>License<\/h2>/.test(html)

/** 扫规范页目录，返回所有开源规范页 [{ slug, file, ...parseSpecPage }]，按 slug 排序 */
export function readOpenSpecPages(dir) {
  const pages = []
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(dir, f), 'utf8')
    if (!isOpenSpecPage(html)) continue
    pages.push({ slug: f.slice(0, -'.html'.length), file: f, ...parseSpecPage(html) })
  }
  return pages.sort((x, y) => (x.slug < y.slug ? -1 : x.slug > y.slug ? 1 : 0)) // 按 slug 排（按文件名排会让 foo-dark.html 跑到 foo.html 前面）
}

/** 所有页的问题摊平成 ["slug: 说明", …] */
export const allProblems = (pages) => pages.flatMap((p) => p.problems.map((x) => `${p.slug}: ${x.message}`))

/** 同一个上游项目的亮 / 暗两套页合并成一条（名称 + npm + 许可 + 署名都一样才算同一个），按名称排序 */
export function groupCredits(pages) {
  const groups = new Map()
  for (const p of pages) {
    const h = p.header
    const key = [h.name, h.npm, h.license, h.copyright].join('\u0000')
    let g = groups.get(key)
    if (!g) groups.set(key, (g = { name: h.name, urls: [], npm: h.npm, license: h.license, copyright: h.copyright, slugs: [] }))
    if (h.url && !g.urls.includes(h.url)) g.urls.push(h.url)
    g.slugs.push(p.slug)
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name) || a.npm.localeCompare(b.npm))
}

/** 页头里出现过的许可标识（规范写法，去重排序）—— 给 ossCredits.ts 里那条汇总核对用 */
export const licenseSet = (pages) => [...new Set(pages.map((p) => p.licenseId ?? p.header.license).filter(Boolean))].sort()

/** 写进 third-party-notices.txt 的那一段（中英并列，沿用文件里其它段的写法） */
export function renderCreditsSection(pages, rule) {
  const groups = groupCredits(pages)
  const lines = []
  lines.push(rule, '设计选型台收录的开源设计系统 / Open-source design systems in the Design picker', rule, '')
  lines.push(`创作参考的设计选型台里有 ${pages.length} 套开源设计系统（来自 ${groups.length} 个上游项目），它们的设计令牌（颜色、字号、圆角等取值）随应用分发。`)
  lines.push('下面每个项目的名称、地址、许可与版权署名都取自对应规范页的页头；许可原文附在同一页的 License 段（安装包内 design-specs/<页面>.html）。')
  lines.push(`The Design picker in References includes ${pages.length} open-source design systems (from ${groups.length} upstream projects); their design tokens (color, type and radius values and the like) ship with the app.`)
  lines.push('Each project\'s name, address, license and copyright below are read from the header of its spec page; the license text is attached in the "License" section of the same page (design-specs/<page>.html inside the app package).', '')
  for (const g of groups) {
    lines.push(g.name)
    lines.push(`  Upstream: ${g.urls.join(' , ')}${g.npm ? ` · npm: ${g.npm}` : ''}`)
    lines.push(`  License: ${g.license} · ${g.copyright}`)
    lines.push(`  原文 / Text: ${g.slugs.map((s) => `design-specs/${s}.html`).join(' , ')}`, '')
  }
  return lines
}
