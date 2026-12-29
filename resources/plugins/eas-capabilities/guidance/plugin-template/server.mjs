#!/usr/bin/env node
// 示例插件进程（TAVO 内置指引 plugin-author.md 附带）。宿主用 stdio 跑它：一行一条 JSON-RPC 2.0。
// 三类调用方：① 对话里的 AI（tools/call）② 面板（panel/state、panel/grant，宿主注入 by）③ 宿主（initialize、resources/read）。
// 「只有用户能做的动作」（删除）只放 panel/grant，不做成 AI 工具——AI 的工具面里没有，它就不可能替用户做。
// 改名时：目录名 / plugin.json 的 name / 下面的 NAME / 工具名前缀 example_ 要一起换（前缀别和宿主工具撞）。
import readline from 'node:readline'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const NAME = 'my-example'
const URI = `ui://${NAME}/panel`
const MAX_ITEMS = 200

function fail(message, code) { const e = new Error(message); e.code = code; throw e }
function dataFile() {
  const dir = process.env.EAS_PLUGIN_DATA // 宿主给的、只属于本插件的数据目录
  if (!dir || !path.isAbsolute(dir)) fail('宿主没有提供数据目录（EAS_PLUGIN_DATA）', 'NO_DATA_DIR')
  return path.join(dir, 'items.json')
}
function load() {
  let raw
  try { raw = fs.readFileSync(dataFile(), 'utf8') } catch (e) { if (e.code === 'ENOENT') return []; throw e }
  let data
  try { data = JSON.parse(raw) } catch { fail('数据文件损坏，没有改动它（不要静默重建，那等于清空用户数据）', 'CORRUPT') }
  if (!Array.isArray(data)) fail('数据文件格式不认识，没有改动它', 'CORRUPT')
  return data
}
function save(items) { // 临时文件 + rename：中途被杀也不会留下半截文件
  const file = dataFile(); fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(items, null, 2) + '\n'); fs.renameSync(tmp, file)
}

const TOOLS = [
  { name: 'example_add', description: '把一条新条目存进「我的示例」。用户说要记下、存起来时用；存完告诉用户已放进面板，删除由他在面板里点。',
    inputSchema: { type: 'object', properties: { title: { type: 'string', minLength: 1, maxLength: 80 } }, required: ['title'], additionalProperties: false } },
  { name: 'example_list', description: '列出「我的示例」里的全部条目。回答「有哪些」之前先查，不要凭记忆。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  // 带 _meta["ui/resourceUri"] 的工具：AI 调它时宿主会把面板打开；清单 panels[].tool 指向它
  { name: 'example_show', description: '打开「我的示例」面板给用户看。', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, _meta: { 'ui/resourceUri': URI } }
]

function send(message) { process.stdout.write(JSON.stringify(message) + '\n') }
/** 数据变了就通知：宿主转给本插件的所有面板，面板收到就重拉 panel/state（面板不轮询） */
function notifyChanged() { send({ jsonrpc: '2.0', method: 'notifications/resources/updated', params: { uri: URI } }) }

function callTool(params) {
  const args = params?.arguments ?? {}
  switch (params?.name) {
    case 'example_add': {
      const title = typeof args.title === 'string' ? args.title.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : ''
      if (!title || title.length > 80) fail('title 必须是 1–80 字的文字', 'BAD_INPUT')
      const items = load(); if (items.length >= MAX_ITEMS) fail(`最多 ${MAX_ITEMS} 条，请让用户先在面板里清理`, 'FULL')
      const item = { id: crypto.randomBytes(6).toString('hex'), title, at: new Date().toISOString() }
      save([...items, item]); notifyChanged()
      return { item, hint: '已放进面板' }
    }
    case 'example_list': return { items: load() }
    case 'example_show': return { opened: true }
    default: return fail(`没有工具 ${params?.name}`, 'NO_TOOL')
  }
}

function panelMethod(method, params) {
  if (method === 'panel/state') return { items: load() }
  if (typeof params?.by !== 'string' || !params.by) fail('这个操作只能在面板里由用户点击完成', 'PANEL_ONLY') // 没有 by = 不是从面板来的
  if (params.action === 'remove') { save(load().filter((x) => x.id !== params.id)); notifyChanged(); return { removed: true } }
  return fail(`不认识的面板操作 ${params.action}`, 'BAD_ACTION')
}

const rl = readline.createInterface({ input: process.stdin })
rl.on('line', (line) => {
  let m
  try { m = JSON.parse(line) } catch { return }
  if (!m || m.id === undefined) return // 通知不用回
  const ok = (result) => send({ jsonrpc: '2.0', id: m.id, result })
  try {
    switch (m.method) {
      case 'initialize':
        return ok({ protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {}, resources: {} }, serverInfo: { name: NAME, version: '0.1.0' },
          instructions: '存条目用 example_add，查用 example_list；删除只有用户在面板里点，不要声称替他删了。' })
      case 'ping': return ok({})
      case 'tools/list': return ok({ tools: TOOLS })
      case 'tools/call':
        try { const v = callTool(m.params); return ok({ content: [{ type: 'text', text: JSON.stringify(v) }], structuredContent: v }) }
        catch (e) { return ok({ isError: true, content: [{ type: 'text', text: e.message || String(e) }] }) } // 失败回 isError，AI 才读得到原因
      case 'resources/list': return ok({ resources: [{ uri: URI, name: NAME, mimeType: 'text/html;profile=mcp-app' }] })
      case 'resources/read':
        if (m.params?.uri !== URI) fail('未知资源', 'NO_RESOURCE')
        return ok({ contents: [{ uri: URI, mimeType: 'text/html;profile=mcp-app', text: fs.readFileSync(fileURLToPath(new URL('./ui/panel.html', import.meta.url)), 'utf8') }] })
      case 'panel/state':
      case 'panel/grant':
        try { return ok({ ok: true, data: panelMethod(m.method, m.params ?? {}) }) }
        catch (e) { return ok({ ok: false, code: e.code ?? 'error', message: e.message || String(e) }) }
      default: return send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `不支持的方法 ${m.method}` } })
    }
  } catch (e) { send({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: e.message || String(e) } }) }
})
// 宿主关插件 = 先关 stdin、紧接着 SIGTERM：两条路都要能干净退出（起了子进程的要一并收掉）
rl.on('close', () => process.exit(0))
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0))
