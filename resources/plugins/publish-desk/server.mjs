#!/usr/bin/env node
// 自媒体助手（插件 id 仍是 publish-desk，数据文件 publish-desk.json、desk_* 工具名都不改——改了老用户的批次和词库会「消失」）：
// AI 把一次宣发按平台分成卡片存进来，用户在面板里逐张复制 / 打开发布页 / 手动点发布。
// P2 起另有选题（desk_topic）、热点（desk_hot）、洞察存档（desk_insight），各存一个 assistant-*.json；
// 「采纳 / 放弃 / 标已发 / 改关注域 / 删报告」只有用户在面板里点（panel/grant，宿主注入 by），AI 的工具面里没有这些动作。
// 插件本身不联网、不碰任何平台账号 —— 登录态在画布网页节点里（宿主的 persist:browser），发布那一下永远是人点。
import readline from 'node:readline'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { listPlatforms, addBatch, updateCard, markCard, archiveBatch, list, exact, checkText, lexicon } from './lib/store.mjs'
import { PLATFORM_IDS } from './lib/platforms.mjs'
import { watchData } from './lib/watch.mjs'
import { createKb } from './lib/kb.mjs'
import { createBackup } from './lib/backup.mjs'
import { createArchive } from './lib/archive.mjs'
import { createAssets } from './lib/assets.mjs'
import { assetTool, assetGrant, resolveMediaRefs } from './lib/assetTool.mjs'
import { topicTool, topicGrant } from './lib/topics.mjs'
import { hotTool, hotGrant } from './lib/hot.mjs'
import { insightTool, insightGrant, describeKinds } from './lib/insight.mjs'
import { metricsTool, metricsGrant } from './lib/metrics.mjs'
import { reviewTool, dataIndex } from './lib/review.mjs'
import { createGuides } from './lib/guide.mjs'
import { kbGuideState, kbGuideGrant } from './lib/kbGuide.mjs'

const URI = 'ui://publish-desk/panel'
const CELL_URI = 'ui://publish-desk/cell'
const VERSION = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./plugin.json', import.meta.url)), 'utf8')).version   // 跟清单同一个版本号（之前写死 0.1.2，早就落后了）
// 宿主按 plugin.json 的 config.fields 把用户授权的目录放进 EAS_PLUGIN_CONFIG；读完立刻删掉环境变量，别留给子进程
const pluginConfig = JSON.parse(process.env.EAS_PLUGIN_CONFIG || 'null')
const kb = createKb(pluginConfig)
// 知识库 assistant.config.json 里预设的热点关注域（面板里没改过时用它，见 lib/hot.mjs）
const hotCfg = () => ({ domains: kb.hotDomains() })
// 归档为文件（只新建文件，写进导出文件夹的「自媒体助手」子文件夹，见 lib/archive.mjs）：全部由用户在面板里点击触发
const archive = createArchive(pluginConfig, undefined, { templates: () => kb.templates() })
const backup = createBackup(pluginConfig, undefined, { templates: () => kb.templates() })   // 可选的「导出文件夹」（读写授权）：备份 / 换电脑用，见 lib/backup.mjs
const assets = createAssets(pluginConfig)   // 素材库（0.4.0）：AI 用 desk_asset 放入，复制进用户授权的素材文件夹，见 lib/assets.mjs
delete process.env.EAS_PLUGIN_CONFIG
const guides = createGuides(fileURLToPath(new URL('./guides', import.meta.url)))   // 随包的方法说明（只读），desk_guide 按需取
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false })
const s = (maxLength) => ({ type: 'string', maxLength })
const platform = { type: 'string', enum: PLATFORM_IDS }
const card = { title: s(300), body: s(40000), tags: { type: 'array', items: s(100), maxItems: 60 }, media: { type: 'array', items: s(4096), maxItems: 20, description: '素材文件的绝对路径（须在已登记项目内，面板才能在访达里定位）' },
  claims: { type: 'array', maxItems: 20, description: '正文里的事实陈述与出处；没有出处的 source 填 null，面板标「待核实」', items: schema({ text: s(200), source: { type: ['string', 'null'], maxLength: 500 } }, ['text']) } }
const TOOLS = [
  { name: 'desk_platforms', description: '列出自媒体助手支持的 14 个平台：发布页地址、字数上限（标明是否官方核实）与注意事项。写各平台文案前先看这里。', inputSchema: schema({}) },
  { name: 'desk_add_batch', description: '新建一个发布批次（一次宣发）。默认给全部 14 个平台各建一张卡片；cards 里给出的平台直接填上文案。每个平台只能一张卡片。', inputSchema: schema({ title: s(120), note: s(2000), platforms: { type: 'array', items: platform, minItems: 1 }, cards: { type: 'array', maxItems: 14, items: schema({ platform, ...card }, ['platform']) } }, ['title']) },
  { name: 'desk_update_card', description: '改某批次里某个平台的卡片（只改给出的字段）。已标记发布的卡片不能改。', inputSchema: schema({ batchId: s(100), platform, ...card }, ['batchId', 'platform']) },
  { name: 'desk_list', description: '不带 batchId：列出批次摘要；带 batchId：返回该批次全部卡片与字数检查结果。', inputSchema: schema({ batchId: s(100), includeArchived: { type: 'boolean' } }) },
  { name: 'desk_mark', description: '改卡片状态：draft 草稿 / ready 待发 / published 已发布（可附发布后的链接）/ skipped 不发。只在用户确认已经发出后才标 published。', inputSchema: schema({ batchId: s(100), platform, status: { type: 'string', enum: ['draft', 'ready', 'published', 'skipped'] }, url: s(2048) }, ['batchId', 'platform', 'status']) },
  { name: 'desk_check', description: '本地检查一段文案的违禁词与平台规则（绝对化用语、承诺保证、站外引流、他平台名、外部链接，以及用户自己记下的词）。每个命中带依据原文出处与建议写法。命中是提示不是禁止：绝对化用语要结合语境判断，请向用户说明理由，别替用户删改。写各平台文案后先自查。', inputSchema: schema({ text: s(40000), platform }, ['text']) },
  { name: 'desk_lexicon', description: '查看词库（list，可按 kind 过滤）；用户说某篇因为某个词被限流 / 删帖时，用 add 记下来（terms、platform、title 说明；date 默认今天）；remove 只能删用户自己记下的。', inputSchema: schema({ action: { type: 'string', enum: ['list', 'add', 'remove'] }, kind: { type: 'string', enum: ['absolute', 'guarantee', 'traffic', 'brand', 'link', 'user'] }, id: s(80), terms: { type: 'array', items: s(40), minItems: 1, maxItems: 20 }, platform, date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, title: s(200), hint: s(300), suggest: s(300) }, ['action']) },
  { name: 'desk_kb', description: '只读查看用户授权的自媒体知识库：map 看有什么（自动识别选题池、排期、候选、指标、画像，识别不了就给目录概览）；read 读一个文件（分页）；search 按关键词搜。知识库是可选的，没连接时会告诉你去面板设置里选目录。', inputSchema: schema({ action: { type: 'string', enum: ['map', 'read', 'search'] }, path: s(512), offset: { type: 'integer', minimum: 0 }, maxChars: { type: 'integer', minimum: 1, maximum: 60000 }, query: s(80), limit: { type: 'integer', minimum: 1, maximum: 30 } }, ['action']) },
  { name: 'desk_topic', description: '选题清单。list 看全部；propose 提新选题（一律进「待你拍板」，采纳 / 放弃只有用户在面板里能做）；update 改字段、采纳后可推进阶段；link 追加对标（≤5）；stage_result 把当前阶段的候选写回面板（stage、items 1–10 条、summary），只写候选、不改阶段、不替用户勾选；import_kb 从知识库候选导入。已放弃 / 已发的不能再改。', inputSchema: schema({ action: { type: 'string', enum: ['list', 'propose', 'update', 'link', 'stage_result', 'import_kb'] }, id: s(40), stage: { type: 'string', enum: ['refs', 'breakdown', 'writing'] }, summary: s(300), items: { type: 'array', minItems: 1, maxItems: 10, items: schema({ text: s(1500), url: s(500), note: s(120) }, ['text']) }, status: { type: 'string', enum: ['proposed', 'adopted', 'refs', 'breakdown', 'writing', 'published', 'dropped'] }, week: { type: 'string', pattern: '^\\d{4}-W\\d{2}$' }, title: s(120), line: s(24), hook: s(300), angle: s(500), note: s(2000), diff: s(500), estMinutes: { type: 'integer', minimum: 1, maximum: 1440 }, file: s(200), refs: { type: 'array', maxItems: 5, items: schema({ url: s(500), note: s(100) }, ['url']) } }, ['action']) },
  { name: 'desk_hot', description: '热点池。插件不联网：热点由你用自己的搜索 / 浏览工具找到，再用 add 存进来，必须带至少 1 个来源链接（同一链接或同名标题会合并，不会重复）。list 返回已分好层的结果：必看（≥2 个独立来源站点且命中用户的关注域，最多 3 条）/ 浏览 / 其他——分层由插件按规则算，你不能指定；14 天没更新的自动消失。关注域是用户的设置，你只能看不能改。', inputSchema: schema({ action: { type: 'string', enum: ['list', 'add'] }, title: s(120), summary: s(300), domain: s(24), sources: { type: 'array', minItems: 1, maxItems: 6, items: schema({ url: s(500), note: s(100) }, ['url']) } }, ['action']) },
  { name: 'desk_insight', description: '洞察存档。你用自己的工具整理完资料后，用 save 存进来；不确定格式先用 kinds 看各类型的必备章节。kind：trend（风向）、topic（选题）、note（自由整理：只要标题和正文，杂乱资料先整理成笔记存这里），以及用户在知识库配置里声明的自定义类型。必须脱敏：正文和来源里不能有 @昵称、作者主页链接、头像或图片。章节名中文或英文都行。带 id 再存 = 覆盖同一份；list 看摘要，get 读正文。删除只有用户能做。', inputSchema: schema({ action: { type: 'string', enum: ['kinds', 'list', 'get', 'save'] }, id: s(40), kind: s(24), title: s(120), subject: s(60), body: s(204800), sources: { type: 'array', maxItems: 10, items: schema({ url: s(500), note: s(100) }, ['url']) } }, ['action']) },
  { name: 'desk_metrics', description: '账号数据（周快照）。插件不联网：用户把平台官方导出文件交给你，你整理成周快照后用 import 导入——数字必须是数字，缺失写 null（不要写 0），同一周再导入会整份替换；不合格整份被拒并告诉你哪里错。list / get 读，note 给某周存你写的复盘文字和下周动作。关联帖子与选题、删除只有用户能做。', inputSchema: schema({ action: { type: 'string', enum: ['import', 'list', 'get', 'note'] }, week: { type: 'string', pattern: '^\\d{4}-W\\d{2}$' }, platform: s(24), headline: schema({ label: s(40), value: { type: ['number', 'null'] }, prev: { type: ['number', 'null'] } }), stages: { type: 'array', maxItems: 8, items: schema({ key: s(24), label: s(40), value: { type: ['number', 'null'] }, target: { type: ['number', 'null'] }, unit: s(8) }, ['key']) }, guardrails: { type: 'array', maxItems: 8, items: schema({ key: s(24), label: s(40), value: { type: ['number', 'null'] }, target: { type: ['number', 'null'] }, unit: s(8) }, ['key']) }, posts: { type: 'array', maxItems: 50, items: schema({ title: s(120), url: s(500), platform: s(24), metrics: { type: 'object', additionalProperties: { type: ['number', 'null'] } }, verdict: s(16), suggestTopicId: s(16) }, ['title']) }, diagnosis: s(2000), nextActions: { type: 'array', maxItems: 10, items: s(200) } }, ['action']) },
  { name: 'desk_review', description: '复盘（只读聚合）：by=week 返回某周的北极星变化、漏斗各段对目标的状态、近几周趋势和作品比率；by=topic 按选题归并作品。只摆数据，不下结论；写诊断时再用 desk_metrics note 存回去。', inputSchema: schema({ by: { type: 'string', enum: ['week', 'topic'] }, week: { type: 'string', pattern: '^\\d{4}-W\\d{2}$' }, platform: s(24), weeks: { type: 'integer', minimum: 1, maximum: 26 } }, ['by']) },
  { name: 'desk_archive', description: '归档或取消归档一个批次（不删除）。', inputSchema: schema({ batchId: s(100), archived: { type: 'boolean' } }, ['batchId', 'archived']) },
  { name: 'desk_asset', description: '素材库：用户的成品素材（图片 / 视频 / 文档）。list 列、get 读一个（含素材文件夹内绝对路径与各平台规格检查）、add 把本地文件放进素材库（复制进用户授权的素材文件夹；凭证与应用数据一律拒收）、update 改标签备注。你不能移出素材，那只有用户在面板里能做。挂到发布卡片时在 media 里写 asset:<id>。', inputSchema: schema({ action: { type: 'string', enum: ['list', 'get', 'add', 'update'] }, id: s(40), kind: { type: 'string', enum: ['image', 'video', 'doc'] }, tag: s(40), query: s(80), limit: { type: 'integer', minimum: 1, maximum: 50 }, path: s(4096), paths: { type: 'array', items: s(4096), minItems: 1, maxItems: 10 }, tags: { type: 'array', items: s(40), maxItems: 20 }, note: s(500) }, ['action']) },
  { name: 'desk_guide', description: '方法说明（按需读）：list 看有哪些指引（id、一句话说明、可读的 refs），read 取某条正文，带 ref 取其下的细则。写完卡片后怎么处理提示、事实怎么给出处，先 list 再 read；只读、不联网。', inputSchema: schema({ action: { type: 'string', enum: ['list', 'read'] }, id: s(40), ref: s(40) }, ['action']) }
]

function kbCall(args) {
  exact(args, ['action', 'path', 'offset', 'maxChars', 'query', 'limit'], 'desk_kb 参数')
  switch (args.action) {
    case 'map': return kb.map()
    case 'read': return kb.read(args)
    case 'search': return kb.search(args)
    default: throw Error('action 无效：只能是 map / read / search')
  }
}

/** 素材在发布卡片里的用法：Map<素材绝对路径, [{ batchId, title, platform }]>（读时现算，不存） */
function usageMap() {
  const m = new Map()
  for (const b of list({ includeArchived: true }).batches ?? []) {
    const full = list({ batchId: b.batchId, includeArchived: true }).batch
    for (const c of full?.cards ?? []) for (const p of c.media ?? []) {
      if (!m.has(p)) m.set(p, [])
      m.get(p).push({ batchId: b.batchId, title: b.title, platform: c.platform })
    }
  }
  return m
}
/** media 里的 `asset:<id>` 先解析成素材文件夹内的绝对路径，store 不认识素材库；解析不到会抛人话 */
async function withAssetMedia(args) {
  if (!args || typeof args !== 'object') return args
  const out = { ...args }
  if (Array.isArray(out.media)) out.media = await resolveMediaRefs(out.media, assets)
  if (Array.isArray(out.cards)) out.cards = await Promise.all(out.cards.map(async (c) => (c && Array.isArray(c.media) ? { ...c, media: await resolveMediaRefs(c.media, assets) } : c)))
  return out
}

async function call(params) {
  exact(params, ['name', 'arguments', '_meta'], '调用')
  const args = params.arguments ?? {}
  switch (params.name) {
    case 'desk_platforms': exact(args, []); return { platforms: listPlatforms() }
    case 'desk_add_batch': return addBatch(await withAssetMedia(args))
    case 'desk_update_card': return updateCard(await withAssetMedia(args))
    case 'desk_asset': return assetTool(args, assets, { usageMap })
    case 'desk_list': return list(args)
    case 'desk_mark': return markCard(args)
    case 'desk_archive': return archiveBatch(args)
    case 'desk_check': return checkText(args)
    case 'desk_lexicon': return lexicon(args)
    case 'desk_kb': return kbCall(args)
    case 'desk_topic': return topicTool(args, kb)
    case 'desk_hot': return hotTool(args, undefined, hotCfg())
    case 'desk_insight': return insightTool(args, kb.templates())
    case 'desk_metrics': return metricsTool(args)
    case 'desk_review': return reviewTool(args)
    case 'desk_guide': return guides.call(args)
    default: throw Error('未知自媒体助手工具')
  }
}

/** 备份与归档：export 写出一个导出子文件夹；list 列出已有导出；import 合并导入某个导出（只合并，不覆盖不删除）；
 *  archive_insight / archive_post / export_topics / export_week 在导出文件夹的「自媒体助手」子文件夹里新建一个 md 文件（不覆盖不改旧文件）。都要面板点击（by） */
async function dataGrant(params) {
  if (typeof params?.by !== 'string' || !params.by) throw Error('这个操作只能在自媒体助手面板里由用户点击完成')
  switch (params.action) {
    case 'export': return backup.exportAll()
    case 'list': return backup.list()
    case 'import': return backup.importFrom(params.name)
    case 'archive_insight': return archive.archiveInsight(params.id)
    case 'archive_post': return archive.archivePost({ batchId: params.batchId, platform: params.platform })
    case 'export_topics': return archive.exportTopics()
    case 'export_week': return archive.exportWeek({ week: params.week, platform: params.platform })
    default: throw Error('未知操作：' + String(params.action))
  }
}

// 面板私有方法（宿主只转发面板来的 panel/*，会话里的 AI 够不到；宿主会注入 by=面板会话 id）。
// panel/state：选题 + 热点（已分层）+ 洞察摘要 + 知识库状态，一次给全；panel/grant：用户才能做的动作，target 选哪一类。
/** 面板的素材页签数据：未配置 → configured:false；配置后整份条目（含绝对路径 / 文件还在不在 / 被用过几次） */
async function assetsPanel() {
  if (!assets.configured) return { configured: false, items: [] }
  // 素材文件夹被改名 / 拔掉、清单损坏时：只让素材页签说人话，不能拖垮 panel/state（选题 / 热点 / 洞察 / 数据都要照常）
  try {
    const u = usageMap()
    const items = (await assets.list({ limit: 2000 })).map((a) => { const absPath = assets.absPathOf(a); return { ...a, absPath, usedIn: (u.get(absPath) ?? []).length } })
    return { configured: true, items }
  } catch (e) { return { configured: true, items: [], error: String(e?.message ?? e).slice(0, 200) } }
}
async function panelCall(method, params) {
  if (method === 'panel/state') {
    const [topics, hot, insights, weeks, index] = await Promise.all([topicTool({ action: 'list' }, kb), hotTool({ action: 'list' }, undefined, hotCfg()), insightTool({ action: 'list' }, kb.templates()), metricsTool({ action: 'list' }), dataIndex()])
    return { topics, hot, insights: { ...insights, kinds: describeKinds(kb.templates()) }, metrics: { weeks: weeks.weeks, cards: index.cards, topics: index.topics }, kb: { connected: kb.connected }, kbGuide: await kbGuideState().catch(() => ({ dismissed: true, started: false, resultSeen: true })), backup: { configured: backup.configured }, assets: await assetsPanel() }
  }
  if (method === 'panel/grant') {
    const { target, ...rest } = params ?? {}
    switch (target) {
      case 'topic': return topicGrant(rest)
      case 'hot': return hotGrant(rest, hotCfg())
      case 'insight': return insightGrant(rest)
      case 'data': return dataGrant(rest)
      case 'metrics': return metricsGrant(rest)
      case 'kbGuide': return kbGuideGrant(rest)   // 知识库连接引导：跳过 / 看过结果 / 重新看（只记用户点过什么，见 lib/kbGuide.mjs）
      case 'asset': return assetGrant(rest, assets)
      default: throw Error('未知操作对象：' + String(target))
    }
  }
  throw Error('不支持的面板方法')
}

function send(message) { process.stdout.write(JSON.stringify(message) + '\n') }
// 数据文件变了（不管谁写的）→ 通知面板重读。只发一条（主面板 uri）：宿主把通知转给本插件的每个面板，
// panel.html 与 cell.html 收到任何 resources/updated 都会重读，发两条 = 每个面板刷两次。握手之后才开始盯，一个进程只盯一次（见 lib/watch.mjs）
let watching = false
function startWatching() {
  const dir = process.env.EAS_PLUGIN_DATA
  if (watching || !dir || !path.isAbsolute(dir)) return
  watching = true
  try { watchData(dir, () => send({ jsonrpc: '2.0', method: 'notifications/resources/updated', params: { uri: URI } })) } catch { watching = false }
}
const ok = (id, result) => send({ jsonrpc: '2.0', id, result })
async function handle(line) {
  let m
  try { m = JSON.parse(line) } catch { return }
  if (m.id === undefined) return
  try {
    switch (m.method) {
      case 'initialize': startWatching(); return ok(m.id, { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'publish-desk', version: VERSION },
        instructions: '用户要把内容发到多个社媒 / 内容平台时：先 desk_guide list 看有哪些方法说明，写任何卡片之前必须先 desk_guide read 与任务相关的指引（写文案就读 check-loop）并照它的步骤做；再 desk_platforms 看各平台限制；先用 desk_check 查草稿，再 desk_add_batch 按平台写好卡片（命中是提示，向用户说明依据，由用户决定）。发布由用户在自媒体助手面板里手动完成，不要声称已经发出。用户的自媒体知识库（只读）用 desk_kb：先 map 看有什么，再 read / search；动手写之前先用 wiki_query 读用户自己的标准与画像（有的话），再读 desk_kb 里的本周选题与排期。知识库没连接时 desk_kb 会提示，请用户去面板设置里选目录，不要猜内容。选题用 desk_topic：propose 的选题一律进「待你拍板」，采纳 / 放弃 / 标已发只有用户在面板里点，不要声称替他定了；用户采纳后你才能把阶段推进到找参考 / 拆解 / 写作；收到以「【面板操作 · 自媒体助手】」开头的用户消息，是用户在面板里点了按钮（采纳 / 开始找参考 / 进入拆解 / 开始写作）：照消息里的要求干这一阶段的活，用 desk_topic stage_result 把候选写回面板（只写候选；不要自己改选题阶段，不要替用户勾选，勾选和进入下一阶段由用户在面板里做），写完只用一句话让用户回面板看并选；用户选好点下一步后，你会收到带着他勾选内容的下一条面板操作消息；可用 import_kb 把知识库的周候选导成待拍板。热点用 desk_hot：插件不联网，先用你自己的搜索找，add 时必须带来源链接，必看 / 浏览 / 其他的分层由插件按规则算，不要自己宣称哪条必看，关注域是用户的设置。账号数据用 desk_metrics：插件不联网，用户把平台官方导出文件交给你，你整理成周快照（headline / stages 漏斗 / guardrails / posts / diagnosis）后 import；数字缺失写 null 不要写 0；不合格整份被拒会告诉你哪里错。要复盘先用 desk_review（by=week 或 by=topic）取聚合，写好诊断再用 desk_metrics note 存回去；帖子与选题的关联、删除周快照只有用户在面板里做，不要声称替他关联了。洞察用 desk_insight：先 kinds 看各类型的必备章节；杂乱资料整理成一份笔记就存为 note（只要标题和正文），要结构化再用 trend / topic 或用户在知识库配置里声明的自定义类型（缺了必备章节会被拒并告知缺哪几节）。正文不得含 @昵称、作者主页链接、头像或图片；存之前自己先脱敏。 素材用 desk_asset：list / get 看用户的素材库，需要时用 add 把本地成品素材（图片 / 视频 / 文档）放进来（插件复制进用户授权的素材文件夹；凭证文件一律拒收，没选素材文件夹时请用户去设置里选）；挂到发布卡片就在 media 里写 asset:<id>。移出素材只有用户在面板里能做，你不能。出稿闭环（细则见 desk_guide 的 check-loop，引用的 references 按需再读）：写之前，知识库里若有 AI-读我.md 或「写作协议」目录，先用 desk_kb 读它们并照做（没有就跳过，不要猜）；稿里凡是数据、日期、引用、排名之类的事实陈述，写进卡片的 claims（text + source），有出处就填来源，没查证过就填 null，面板会标「待核实」，不要编造出处；存卡后 desk_check 自查，desk_add_batch / desk_update_card / desk_mark 返回的 hits（违禁词）、lint（字数规格）、warnings（标待发时附带）逐条处理，改掉或向用户说明语境，不要无视；这些都只是提示，不拦截，最终由用户定。备好到「待发」为止，发布永远由用户本人点。' })
      case 'ping': return ok(m.id, {})
      case 'panel/state':
      case 'panel/grant':
        return ok(m.id, await panelCall(m.method, m.params))
      case 'tools/list': return ok(m.id, { tools: TOOLS })
      case 'tools/call':
        try {
          const value = await call(m.params ?? {})
          return ok(m.id, { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value })
        } catch (err) { return ok(m.id, { isError: true, content: [{ type: 'text', text: err.message || String(err) }] }) }
      case 'resources/list': return ok(m.id, { resources: [{ uri: URI, name: '自媒体助手', mimeType: 'text/html;profile=mcp-app' }, { uri: CELL_URI, name: '自媒体助手 · 格子', mimeType: 'text/html;profile=mcp-app' }] })
      case 'resources/read': {
        const file = { [URI]: 'panel.html', [CELL_URI]: 'cell.html' }[m.params?.uri]
        if (!file) throw Error('未知资源')
        return ok(m.id, { contents: [{ uri: m.params.uri, mimeType: 'text/html;profile=mcp-app', text: fs.readFileSync(fileURLToPath(new URL('./ui/' + file, import.meta.url)), 'utf8') }] })
      }
      default: return send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: '不支持的方法' } })
    }
  } catch (err) { send({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: err.message || String(err) } }) }
}

// stdin 关闭 = 宿主没了（崩溃 / 被强杀 / 更新重启）。本服务常驻监听数据目录，不主动退出就会一直留在用户机器上（2026-11-03，
// src/main/plugins/pluginStdinExit.test.ts 钉住）。先等已经在处理的请求回完话再退：升级验收脚本和单测都是「写完输入就关 stdin、再等回包」。
let inflight = 0, stdinClosed = false
const exitWhenIdle = () => { if (stdinClosed && inflight === 0) process.stdout.write('', () => process.exit(0)) }
const rl = readline.createInterface({ input: process.stdin })
rl.on('line', async (line) => { inflight++; try { await handle(line) } finally { inflight--; exitWhenIdle() } })
rl.on('close', () => { stdinClosed = true; exitWhenIdle() })
