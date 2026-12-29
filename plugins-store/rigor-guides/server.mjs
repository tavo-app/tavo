#!/usr/bin/env node
// 工程纪律 —— Eas-Term 插件进程（eas-plugin-dev 脚手架生成）。
// 宿主用 stdio 跑它：一行一条 JSON-RPC 2.0。三类调用方：
//   ① 对话里的 AI：tools/call（工具只出现在接了本插件的对话里）
//   ② 面板：panel/state、panel/grant（宿主只转发面板来的 panel/*，并注入 by=面板会话 id；AI 够不到）
//   ③ 宿主自己：initialize、resources/read（取面板 HTML）
// 「只有用户能做的动作」（删除一条记录——AI 记错了，或者这条规则后来证明不必要）只放在 panel/grant，不做成 AI 工具；
// 升级强制等级不算「只有用户能做」：那是 AI 根据代码改动判断的，做成 rigor_log 工具。
import readline from 'node:readline'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openStore, LEVEL_WITHOUT_CHECK } from './lib/rules.mjs'
import { runCheck, killRunningChecks } from './lib/runCheck.mjs'

const manifest = JSON.parse(fs.readFileSync(new URL('./plugin.json', import.meta.url), 'utf8'))
const NAME = manifest.name
const VERSION = manifest.version
const URI = `ui://${NAME}/panel`
// global：数据放宿主给的 EAS_PLUGIN_DATA（userData/plugin-data/<名>/），所有项目共用一份。
// project：数据放项目根下 .eas/<名>/，项目根由宿主校验后给（清单 permissions.project + requirements.capabilities 'context.project'）。
const SCOPE = 'project'

const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false })
const str = (maxLength) => ({ type: 'string', minLength: 1, maxLength })
const LEVELS = ['architecture', 'types', 'lint-ci', 'tests', 'docs-only']
// 工具描述是写给 AI 看的：说清「什么时候用、用完怎么跟用户说」，别写实现细节。名字带前缀，避免和宿主工具同名（同名会被宿主摘掉）。
const TOOLS = [
  {
    name: 'rigor_log',
    description: '记一类重复错误，并落下一条真能拦住它的检查。**check 会被插件当场跑一遍，跑不通就登记不上**（所以别先声称已登记）。check 写一条短命令，比如 npm test 或 node --test test/x.test.mjs。先 rigor_list 查过再来：第一次按 architecture>types>lint-ci>tests 选能生效的最高一级；复发必须比上次更高一级。只有确实没法编码、纯靠判断的事才用 docs-only（那一级拦不住任何东西，会被如实标红）。',
    inputSchema: schema(
      { category: str(120), level: { type: 'string', enum: LEVELS }, location: str(200), check: str(400) },
      ['category', 'level', 'location']
    )
  },
  {
    name: 'rigor_recheck',
    description: '把规则表里登记过的检查全部重跑一遍，报告哪几道护栏还绿、哪几道已经红了。接手一个项目、或者怀疑以前立的规矩已经失效时用。',
    inputSchema: schema({})
  },
  {
    name: 'rigor_list',
    description: '查这个项目规则表里已经登记的错误类别。发现一类错误第二次出现、或要判断该不该升级强制手段之前，先查这个，不要凭记忆。',
    inputSchema: schema({ level: { type: 'string', enum: [...LEVELS, 'all'] }, limit: { type: 'integer', minimum: 1, maximum: 100 } })
  }
  // 故意不给面板配一个带 _meta["ui/resourceUri"] 的「打开」工具：这个面板只给用户看覆盖率，
  // 不该因为 AI 记了一条规则就自己弹出来打断用户。面板仍然存在、仍然实时刷新，
  // 用户要看就自己从 Frame 右键 → 插件里打开，不靠 AI 代劳。
]

function fail(message, code) { const e = new Error(message); e.code = code; throw e }

/** 按调用方拿到存储。tools/call 的项目根在 _meta.eas.context.cwd；panel/* 的在顶层 cwd（宿主已改写成校验过的根，校验不过直接拒）。 */
function storeFor(params, from) {
  if (SCOPE === 'project') {
    const root = from === 'panel' ? params?.cwd : params?._meta?.eas?.context?.cwd
    if (typeof root !== 'string' || !path.isAbsolute(root)) fail('缺少项目上下文：请在项目里的对话或面板中使用工程纪律', 'NO_PROJECT')
    // 仓库里能提交软链：.eas 或 .eas/<名> 要是软链，写入就被引到项目外（插件进程没有 OS 沙箱）——见到就拒
    for (const dir of [path.join(root, '.eas'), path.join(root, '.eas', NAME)]) {
      const st = fs.lstatSync(dir, { throwIfNoEntry: false })
      if (st && (st.isSymbolicLink() || !st.isDirectory())) fail(`${dir} 是软链或不是目录，为安全起见不读写`, 'UNSAFE_PATH')
    }
    return openStore(path.join(root, '.eas', NAME, 'rules-v2.json'))
  }
  const dir = process.env.EAS_PLUGIN_DATA
  if (!dir || !path.isAbsolute(dir)) fail('宿主没有提供插件数据目录（EAS_PLUGIN_DATA）', 'NO_DATA_DIR')
  return openStore(path.join(dir, 'rules-v2.json'))
}

/** 检查命令在哪儿跑：和存储同源，用宿主校验过的项目根 */
function projectRoot(params, from) {
  const root = from === 'panel' ? params?.cwd : params?._meta?.eas?.context?.cwd
  if (typeof root !== 'string' || !path.isAbsolute(root)) fail('缺少项目上下文', 'NO_PROJECT')
  return root
}

function send(message) { process.stdout.write(JSON.stringify(message) + '\n') }
/** 数据变了就通知：宿主把插件主动发的通知原样转给本插件的所有面板（停靠页签、画布节点都算），面板收到就重拉 panel/state。 */
function notifyChanged() { send({ jsonrpc: '2.0', method: 'notifications/resources/updated', params: { uri: URI } }) }

async function callTool(params) {
  const args = params?.arguments ?? {}
  switch (params?.name) {
    case 'rigor_log': {
      const store = storeFor(params, 'ai')
      const needsCheck = args.level !== LEVEL_WITHOUT_CHECK
      let result = null
      if (needsCheck) {
        if (!args.check) fail(`level=${args.level} 必须给 check：一条能跑起来、而且现在就该是绿的命令（比如 npm test）。确实没法编码成检查就用 docs-only，但那一级拦不住任何东西。`, 'NEED_CHECK')
        // 关键一步：插件**亲自跑**这条检查。结果是真的，AI 编不出来；跑不通就登记不上。
        result = await runCheck({ cwd: projectRoot(params, 'ai'), command: args.check })
        if (!result.ok) {
          fail(`这条检查没跑通，所以没有登记——先把它弄绿再来。\n$ ${result.command}\n退出码 ${result.code ?? '(超时/起不来)'}\n${result.output}`, 'CHECK_RED')
        }
      }
      const { rule, previousLevel, escalated } = store.log({ category: args.category, level: args.level, location: args.location, checkCommand: args.check, checkResult: result })
      notifyChanged()
      const hint = rule.count > 1
        ? (escalated ? `第 ${rule.count} 次出现，强制手段从 ${previousLevel} 升到 ${rule.level}` : `第 ${rule.count} 次出现，但强制手段还停在 ${rule.level}——复发却没升级，这类错误还会再来`)
        : (needsCheck ? `已登记，检查当场跑通（${result.ms}ms）` : '已登记为 docs-only：没有可执行的检查，拦不住任何东西')
      return { rule, escalated, hint }
    }
    case 'rigor_list':
      return storeFor(params, 'ai').list({ level: args.level ?? 'all', limit: args.limit ?? 50 })
    case 'rigor_recheck': {
      const store = storeFor(params, 'ai')
      const root = projectRoot(params, 'ai')
      const { rules } = store.list({ limit: 300 })
      const results = []
      for (const rule of rules) {
        if (!rule.check) { results.push({ category: rule.category, level: rule.level, status: 'no-check' }); continue }
        const r = await runCheck({ cwd: root, command: rule.check.command })
        store.recordRun(rule.id, r)
        results.push({ category: rule.category, level: rule.level, command: r.command, status: r.ok ? 'green' : 'red', code: r.code, ...(r.ok ? {} : { output: r.output.slice(-600) }) })
      }
      notifyChanged()
      const red = results.filter((x) => x.status === 'red')
      return { total: results.length, red: red.length, results, hint: red.length ? `${red.length} 道护栏已经红了，先修它们` : '所有登记过的护栏仍然是绿的' }
    }
    default:
      fail(`没有工具 ${params?.name}`, 'NO_TOOL')
  }
}

function panelMethod(method, params) {
  const store = storeFor(params, 'panel')
  if (method === 'panel/state') return { scope: SCOPE, ...store.list({ level: 'all', limit: 500 }) }
  // panel/grant：宿主只转发面板来的调用并注入 by；没有 by 说明不是从面板来的，拒绝
  if (typeof params?.by !== 'string' || !params.by) fail('这个操作只能在面板里由用户点击完成', 'PANEL_ONLY')
  let result
  switch (params.action) {
    case 'remove': result = store.remove(params.id); break
    default: fail(`不认识的面板操作 ${params.action}`, 'BAD_ACTION')
  }
  notifyChanged()
  return result
}

function panelHtml() { return fs.readFileSync(fileURLToPath(new URL('./ui/panel.html', import.meta.url)), 'utf8') }

const rl = readline.createInterface({ input: process.stdin })
rl.on('line', (line) => {
  let m
  try { m = JSON.parse(line) } catch { return }
  if (!m || m.id === undefined) return // 通知（如 notifications/initialized）不用回
  const ok = (result) => send({ jsonrpc: '2.0', id: m.id, result })
  try {
    switch (m.method) {
      case 'initialize':
        return ok({
          protocolVersion: m.params?.protocolVersion ?? '2025-06-18',
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: NAME, version: VERSION },
          // 握手说明会进 AI 的工具说明（宿主截到 4000 字）。常驻红线：漏读会直接导致「假装做了」「同一个错误反复复发」
          // 或「面板在用户没点的情况下自己弹出来打断他」，不能挪进指引（guides.md：红线常驻、手艺按需）。和清单 guide 不要互相矛盾。
          // 0.2.0 起最重要的一条是：登记必须带一条真能跑的检查，而且由插件当场跑——所以「我已经登记了」这句话在工具回来之前都不能说。
          instructions: '同一类错误第二次出现时，先用 rigor_list 查规则表，再用 rigor_log 登记：**必须给 check（一条能跑的短命令），插件会当场跑一遍，跑不通就登记不上**，所以在工具返回之前不要说「已经登记」。没查到就按 architecture>types>lint-ci>tests 选能生效的最高一级；复发必须比上次更高一级。只有确实没法编码成检查的才用 docs-only，那一级拦不住任何东西。声称一个改动或修复已经完成前，必须真的运行、读实际值或看 diff，不能凭编译通过或自称。这个插件没有打开面板的工具——面板只给用户自己看，不要说「已经帮你打开面板」，什么时候看由用户决定。'
        })
      case 'ping': return ok({})
      case 'tools/list': return ok({ tools: TOOLS })
      case 'tools/call':
        // 0.2.0 起 rigor_log / rigor_recheck 会真的起子进程跑检查，所以这里是异步的
        return void callTool(m.params)
          .then((value) => ok({ content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value }))
          // 工具失败用 isError 结果回给 AI（它能读懂原因再决定怎么跟用户说），不要回 JSON-RPC error。
          // 「检查跑红了」正是走这条路回去的：AI 会看到真实的退出码和输出，而不是一句含糊的失败。
          .catch((e) => ok({ isError: true, content: [{ type: 'text', text: e.message || String(e) }] }))
      case 'resources/list': return ok({ resources: [{ uri: URI, name: manifest.displayName, mimeType: 'text/html;profile=mcp-app' }] })
      case 'resources/read':
        if (m.params?.uri !== URI) fail('未知资源', 'NO_RESOURCE')
        return ok({ contents: [{ uri: URI, mimeType: 'text/html;profile=mcp-app', text: panelHtml() }] })
      case 'panel/state':
      case 'panel/grant':
        try { return ok({ ok: true, data: panelMethod(m.method, m.params ?? {}) }) }
        catch (e) { return ok({ ok: false, code: e.code ?? 'error', message: e.message || String(e) }) }
      default:
        return send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `不支持的方法 ${m.method}` } })
    }
  } catch (e) {
    send({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: e.message || String(e) } })
  }
})
// 宿主关插件 = 先关 stdin、紧接着 SIGTERM。两条路都要能干净退出；
// 0.2.0 起检查是真的子进程（npm test 还会再起 node），走哪条路都要先把它们连进程组收掉，否则留孤儿。
const bye = () => { killRunningChecks(); process.exit(0) }
rl.on('close', bye)
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, bye)
