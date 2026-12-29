#!/usr/bin/env node
// 视频插件 P0 探针（2026-10-05）。只在开发实例里装，不进安装包、不上架。
// 量的是：面板里 Canvas2D + WebCodecs 渲染导出走不走得通、多大的数据能在面板和插件进程之间搬、分块落盘是否完整。
// 写盘只写 <项目>/video/probe/，绝不写插件自身目录（宿主监视插件目录，写了会重启进程）。
import readline from 'node:readline'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import {fileURLToPath} from 'node:url'

const URI = 'ui://video-probe/panel'
const here = p => fileURLToPath(new URL(p, import.meta.url))
// 开发实例启动脚本会把测试字体放进 fixtures/（不提交，字体另有许可）；没有就退回系统字体
const FONT_FILE = process.env.VIDEO_PROBE_FONT || (fs.existsSync(here('./fixtures/font.ttf')) ? here('./fixtures/font.ttf') : '/System/Library/Fonts/Supplemental/AppleGothic.ttf')
const schema = (properties, required = []) => ({type: 'object', properties, required, additionalProperties: false})
const str = {type: 'string'}, int = {type: 'integer'}

const TOOLS = [
  {name: 'video_probe_show', description: '打开视频探针面板。', inputSchema: schema({}), _meta: {'ui/resourceUri': URI}},
  {name: 'video_probe_run', description: '请面板跑一组实测（面板必须已打开）。返回 jobId，用 video_probe_status 轮询。', inputSchema: schema({suite: {type: 'string', enum: ['env', 'render', 'load', 'decode', 'all']}, seconds: {type: 'integer', minimum: 1, maximum: 60}, fps: {type: 'integer', enum: [24, 25, 30, 60]}, width: int, height: int, chunkMB: {type: 'number', minimum: 0.25, maximum: 8}}, ['suite'])},
  {name: 'video_probe_status', description: '查询一次实测的状态与结果。', inputSchema: schema({jobId: str}, ['jobId'])},
  // 以下由面板调用
  {name: 'video_probe_claim', description: '面板领取排队中的实测。', inputSchema: schema({jobId: str})},
  {name: 'video_probe_chunk', description: '面板分块写入导出文件。', inputSchema: schema({jobId: str, name: str, index: int, total: int, data: str, sha256: str}, ['jobId', 'name', 'index', 'total', 'data'])},
  {name: 'video_probe_report', description: '面板回报实测结果。', inputSchema: schema({jobId: str, result: {type: 'object'}}, ['jobId', 'result'])},
  {name: 'video_probe_blob', description: '面板拉一段确定性测试数据（量 tools/call 回程搬运）。', inputSchema: schema({bytes: {type: 'integer', minimum: 1, maximum: 64 * 1024 * 1024}, seed: int}, ['bytes'])},
  {name: 'video_probe_readback', description: '面板读回已落盘的文件片段（量解封装 + 解码）。', inputSchema: schema({name: str, offset: int, length: int}, ['name'])}
]

const jobs = new Map()
const NO_PANEL_MS = 6000

function bytesOf(n, seed = 1) {
  // 确定性伪随机，避免压缩把搬运量骗小
  const b = Buffer.allocUnsafe(n)
  let x = (seed * 2654435761) >>> 0 || 1
  for (let i = 0; i < n; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; b[i] = x & 255 }
  return b
}
const sha = b => crypto.createHash('sha256').update(b).digest('hex')

function probeDir(p) {
  const cwd = p?._meta?.eas?.context?.cwd
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw Error('缺少宿主项目上下文')
  const root = fs.realpathSync(cwd)
  const dir = path.join(root, 'video', 'probe')
  fs.mkdirSync(dir, {recursive: true})
  if (!fs.realpathSync(dir).startsWith(root + path.sep)) throw Error('落盘目录越出项目')
  if (fs.realpathSync(dir).startsWith(fs.realpathSync(here('.')))) throw Error('不能写进插件自身目录')
  return dir
}
function safeName(name) {
  if (typeof name !== 'string' || !/^[\w.-]{1,80}$/.test(name) || name.startsWith('.')) throw Error('文件名不合法')
  return name
}

function call(p) {
  const a = p.arguments ?? {}
  switch (p.name) {
    case 'video_probe_show': return {ok: true}
    case 'video_probe_run': {
      const jobId = crypto.randomUUID().slice(0, 8)
      jobs.set(jobId, {jobId, status: 'queued', request: a, queuedAt: Date.now()})
      return {jobId, status: 'queued', note: '面板收到通知后开始；6 秒内没被领取视为面板未打开'}
    }
    case 'video_probe_status': {
      const j = jobs.get(a.jobId)
      if (!j) throw Error('没有这个 jobId')
      if (j.status === 'queued' && Date.now() - j.queuedAt > NO_PANEL_MS) return {...j, status: 'no-panel', error: '视频面板没有打开，请先打开面板再试'}
      return j
    }
    case 'video_probe_claim': {
      const list = a.jobId ? [jobs.get(a.jobId)].filter(Boolean) : [...jobs.values()]
      const j = list.find(x => x.status === 'queued')
      if (!j) return {job: null}
      j.status = 'running'; j.claimedAt = Date.now()
      return {job: j}
    }
    case 'video_probe_chunk': {
      const dir = probeDir(p), name = safeName(a.name)
      const part = path.join(dir, name + '.part'), buf = Buffer.from(a.data, 'base64')
      if (a.index === 0) fs.writeFileSync(part, buf); else fs.appendFileSync(part, buf)
      if (a.index < a.total - 1) return {ok: true, index: a.index, bytes: buf.length}
      const full = fs.readFileSync(part), digest = sha(full)
      if (a.sha256 && a.sha256 !== digest) { fs.rmSync(part); throw Error(`校验不一致：面板 ${a.sha256.slice(0, 12)} / 落盘 ${digest.slice(0, 12)}`) }
      const out = path.join(dir, name)
      fs.renameSync(part, out)
      return {ok: true, path: out, bytes: full.length, sha256: digest}
    }
    case 'video_probe_report': {
      const j = jobs.get(a.jobId)
      if (!j) throw Error('没有这个 jobId')
      Object.assign(j, {status: a.result?.error ? 'failed' : 'done', result: a.result, doneAt: Date.now()})
      try { fs.writeFileSync(path.join(probeDir(p), `result-${a.jobId}.json`), JSON.stringify(j, null, 2)) } catch (e) { j.writeError = e.message }
      return {ok: true}
    }
    case 'video_probe_blob': {
      const b = bytesOf(a.bytes, a.seed ?? 1)
      return {data: b.toString('base64'), sha256: sha(b), bytes: b.length}
    }
    case 'video_probe_readback': {
      const file = path.join(probeDir(p), safeName(a.name))
      const all = fs.readFileSync(file), off = a.offset ?? 0, len = Math.min(a.length ?? all.length, all.length - off)
      return {data: all.subarray(off, off + len).toString('base64'), total: all.length}
    }
    default: throw Error('未知工具')
  }
}

function readResource(uri) {
  if (uri === URI) {
    const muxer = fs.readFileSync(here('./vendor/mp4-muxer.js'), 'utf8')
    const html = fs.readFileSync(here('./ui/panel.html'), 'utf8').replace('/*__MP4_MUXER__*/', () => muxer)
    return {uri, mimeType: 'text/html;profile=mcp-app', text: html}
  }
  const m = /^ui:\/\/video-probe\/blob\/(\d+)$/.exec(uri)
  if (m) { const b = bytesOf(Math.min(+m[1], 64 * 1024 * 1024), 7); return {uri, mimeType: 'text/plain', text: b.toString('base64'), _meta: {sha256: sha(b)}} }
  if (uri === 'ui://video-probe/font') { const b = fs.readFileSync(FONT_FILE); return {uri, mimeType: 'text/plain', text: b.toString('base64'), _meta: {bytes: b.length, file: path.basename(FONT_FILE)}} }
  throw Error('未知资源')
}

const send = m => process.stdout.write(JSON.stringify(m) + '\n')
readline.createInterface({input: process.stdin}).on('line', line => {
  let m
  try { m = JSON.parse(line) } catch { return }
  if (m.id === undefined) return
  try {
    let result
    switch (m.method) {
      case 'initialize': result = {protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: {tools: {}, resources: {}}, serverInfo: {name: 'video-probe', version: '0.0.1'}}; break
      case 'ping': result = {}; break
      case 'tools/list': result = {tools: TOOLS}; break
      case 'tools/call':
        try { const data = call(m.params); result = {content: [{type: 'text', text: m.params.name === 'video_probe_blob' || m.params.name === 'video_probe_readback' ? `${data.bytes ?? data.total} bytes` : JSON.stringify(data)}], structuredContent: data} }
        catch (e) { result = {isError: true, content: [{type: 'text', text: e.message}]} }
        break
      case 'resources/list': result = {resources: [{uri: URI, name: '视频探针', mimeType: 'text/html;profile=mcp-app'}]}; break
      case 'resources/read': result = {contents: [readResource(m.params?.uri)]}; break
      default: send({jsonrpc: '2.0', id: m.id, error: {code: -32601, message: '不支持的方法'}}); return
    }
    send({jsonrpc: '2.0', id: m.id, result})
  } catch (e) { send({jsonrpc: '2.0', id: m.id, error: {code: -32603, message: e.message}}) }
})
