// 知识库（wiki_ 一族）七个工具在渲染层的执行体。从 mcpHandler.ts 的 runTool 里原样搬出来（降熵 D1 第一步），
// runTool 里只留一句按名字的分发；加 / 删这一族的工具，两边的名字要一起改（mcpWikiTools.test.ts 钉着）。
// 这里的中文都是回给 AI 的工具结果与提示，不进界面，所以逐行 i18n-allow、不走词典。
import type { ArchiveItem } from '../../shared/types'
import type { useStore } from './store'
import { createArchiveBaseLedger } from './features/wiki/archiveBase.ts'

/** 每个会话最近一次批准的归档落在哪个库：wiki_archive_exec 换库就拒（终审 M3） */
const archiveLedger = createArchiveBaseLedger()
const archiveKey = (ctx: WikiToolCtx): string => ctx.agentSessionId ?? ctx.ptyId ?? ''

/** 只用到调用方身份里的这两项（mcpHandler 的 Ctx 结构上兼容） */
interface WikiToolCtx {
  ptyId?: string
  agentSessionId?: string
}

type Args = Record<string, unknown>
type WikiToolStore = Pick<ReturnType<typeof useStore.getState>, 'requestArchivePlan'>

export async function runWikiTool(tool: string, args: Args, ctx: WikiToolCtx, s: WikiToolStore): Promise<unknown> {
  // ── 知识库查询：内容离开本机进程边界的唯一通道，见 preload wiki.query 的注释 ──
  if (tool === 'wiki_query') {
    const r = await window.api.wiki.query(typeof args.base === 'string' && args.base ? args.base : undefined)
    // 指定了库名但没有这个库：只给库名清单的指引，不含任何路径
    if (r.baseNotFound) return { configured: true, hint: '没有叫这个名字的知识库，先调 wiki_list 看库名，再用 base 参数指定' } // i18n-allow: 发给 AI 的提示
    if (!r.configured) return { configured: false, hint: '用户还没配置知识库，不用做任何事，也别主动建议他去建一个' } // i18n-allow: 回给 AI 的工具结果
    // 库有自定义分类配置，但读不出来——不能落进下面「正常返回」那支：这里没有 dirs/
    // library，是刻意的，别去猜内置分类长什么样、更别照内置形状写笔记或建目录，
    // 那会把这个自定义库的目录结构写乱，而且不可逆。
    if (r.taxonomyBroken) {
      return {
        configured: true,
        hint:
          '这个知识库有自定义分类配置（.eas-wiki.json），但现在读不出来' + // i18n-allow: 回给 AI 的工具结果
          (r.taxonomyError ? `（${r.taxonomyError}）` : '') +
          '。别按内置分类猜——me/people/methods 这些目录在这个库里大概率不存在，写进去会把库的结构写乱且不可逆。' + // i18n-allow: 回给 AI 的工具结果
          '这个状态下什么都别做：不要归档、不要新建笔记、不要建目录。用户问起就告诉他去把 .eas-wiki.json 改好，改好后再查一次就恢复了。' // i18n-allow: 回给 AI 的工具结果
      }
    }
    if (!r.exists || r.looksEmpty) {
      return {
        configured: true,
        exists: r.exists,
        looksEmpty: r.looksEmpty,
        hint: r.looksEmpty
          ? '目录存在但读不到里面的内容，可能是指错了位置，也可能是权限/挂载问题——别猜内容，直接告诉用户这个情况' // i18n-allow: 回给 AI 的工具结果
          : '上次设的位置现在找不到了，可能被移走或网络盘没挂上' // i18n-allow: 回给 AI 的工具结果
      }
    }
    return {
      base: r.base,
      dirs: r.dirs,
      library: r.library,
      index: r.index,
      hint:
        'index 是全库摘要，挑 1-3 篇相关的：先用 wiki_open 看对应文件夹里每篇的标题/摘要/标签，再用 wiki_read 读原文（库的真实路径不对你开放，不要自己拼路径或用 Read），回答注明出处，答完调一次 wiki_log(action=query)。' + // i18n-allow: 发给 AI 的提示
        (r.library
          ? '这个库的分类是用户自定义的（见 library 字段）：按 library 每项的 name/purpose 判断东西该往哪放，' + // i18n-allow: 回给 AI 的工具结果
            '忽略 dirs——dirs 是内置分类的形状，在这个库里不存在。library 里 role 为 "inbox"/"raw" 的目录放的是原件，只读不改。' // i18n-allow: 回给 AI 的工具结果
          : '产出要带用户个人风格、或他问关于自己的问题时，先看 dirs.me（和 dirs.people 别混，那是他研究的别人）。') // i18n-allow: 回给 AI 的工具结果
    }
  }

  // ── 知识库归档 ────────────────────────────────────────────────
  if (tool === 'wiki_inbox') {
    const items = await window.api.wiki.inbox()
    const now = Date.now()
    // 配置坏掉时 window.api.wiki.inbox() 读的是内置回落算出来的目录名，对这个自定义库
    // 大概率是错的（真实收件箱叫别的名字）——这份列表很可能是空的或不完整，但那不代表
    // 收件箱真的空/干净。不查一下会让 agent 自信地告诉用户「没什么可整理的」，
    // 而用户真实的收件箱可能堆着一堆——这正是这个库最核心的功能被"看起来空了"污染。
    const st = await window.api.wiki.status()
    if (st.taxonomyState === 'broken') {
      return {
        items: items.map((x) => ({ name: x.name, size: x.size, days: Math.floor((now - x.at) / 86400000) })),
        hint:
          '这个知识库的分类配置读不出来，上面这份列表按的是猜出来的位置，很可能不是用户真实的收件箱——' + // i18n-allow: 回给 AI 的工具结果
          '不要说"收件箱是空的"或据此下结论，先让用户去把 .eas-wiki.json 改好。' // i18n-allow: 回给 AI 的工具结果
      }
    }
    return {
      items: items.map((x) => ({
        name: x.name,
        size: x.size,
        days: Math.floor((now - x.at) / 86400000)
      }))
    }
  }

  if (tool === 'wiki_lint') {
    const findings = await window.api.wiki.lint()
    return {
      findings,
      total: findings.length,
      hint:
        '以上只是结构问题。还需要你读内容才能发现的：页面之间的矛盾、被新素材推翻的旧结论、' + // i18n-allow: 回给 AI 的工具结果
        '反复出现却没有独立页面的概念。只出报告，别自动改。' // i18n-allow: 回给 AI 的工具结果
    }
  }

  if (tool === 'wiki_log') {
    const action = String(args.action ?? 'query') as 'ingest' | 'query' | 'lint'
    const r = await window.api.wiki.log(action, String(args.title ?? ''), typeof args.base === 'string' && args.base ? args.base : undefined)
    return { ok: r.ok }
  }

  if (tool === 'wiki_transcript') {
    const name = String(args.name ?? '')
    if (!name) throw new Error('缺少 name') // i18n-allow: 回给 AI 的工具结果
    const text = await window.api.wiki.transcript(name)
    return text ? { name, text } : { name, text: null, hint: '还没转完，或者这个文件里没有可识别的音轨' } // i18n-allow: 回给 AI 的工具结果
  }

  if (tool === 'wiki_archive_plan') {
    const raw = Array.isArray(args.items) ? (args.items as ArchiveItem[]) : []
    const items = raw
      .map((x) => ({
        name: String(x?.name ?? '').trim(),
        rename: x?.rename ? String(x.rename) : undefined,
        note: x?.note ? String(x.note) : undefined,
        reason: x?.reason ? String(x.reason) : undefined
      }))
      .filter((x) => x.name)
    if (!items.length) throw new Error('计划是空的') // i18n-allow: 回给 AI 的工具结果
    // 落点检查提前到这里：自定义库没有 role:"raw" 目录时，以前要等到 wiki_archive_exec
    // 才会失败——用户已经走完一遍确认流程、点了「同意移动我的文件」才被告知没法归档。
    // 提前查一遍，没有落点直接报错，不让用户白点这一遍。
    // base 与 wiki_archive_exec 同一套解析（缺省 = 默认本地库）；回带解析后的库名，面板上写明是哪个库
    const planBase = typeof args.base === 'string' && args.base ? args.base : undefined
    const dirCheck = await window.api.wiki.archiveDirCheck(planBase)
    if (!dirCheck.ok) throw new Error(dirCheck.error ?? '没有可归档的目录') // i18n-allow: 回给 AI 的工具结果
    // 阻塞等用户在界面上过目。这是整个第 2 期的安全核心：
    // 失败模式不是「分类不准」，是「我那个文件去哪了」——发生一次就再没人敢往里放东西
    const approved = await s.requestArchivePlan(items, dirCheck.base)
    if (!approved) return { approved: [], cancelled: true, hint: '用户取消了这次归档，什么都没动。' } // i18n-allow: 回给 AI 的工具结果
    if (dirCheck.base) archiveLedger.approve(archiveKey(ctx), dirCheck.base)
    return {
      approved,
      ...(dirCheck.base ? { base: dirCheck.base } : {}),
      hint: '用户批准了这些。接下来：先调 wiki_archive_exec 搬文件（base 填同一个库），再写笔记、更新 index.md 和 log.md。' // i18n-allow: 回给 AI 的工具结果
    }
  }

  if (tool === 'wiki_archive_exec') {
    const raw = Array.isArray(args.items) ? (args.items as ArchiveItem[]) : []
    const execBase = typeof args.base === 'string' && args.base ? args.base : undefined
    // 用户批的是「搬进那个库」：exec 解析出的库与批准时不同就拒（库名可以给模型看，路径不行）
    const resolved = await window.api.wiki.archiveDirCheck(execBase)
    if (resolved.ok && resolved.base) {
      const c = archiveLedger.check(archiveKey(ctx), resolved.base)
      if (!c.ok) throw new Error(`用户批准的是归档到「${c.planned}」库，这次 wiki_archive_exec 指向了「${resolved.base}」库；请用同一个库（base 填「${c.planned}」），或重新提交 wiki_archive_plan 让用户过目`) // i18n-allow: 回给 AI 的工具结果
    }
    const r = await window.api.wiki.archive(raw, execBase)
    if (!r.ok) throw new Error(r.error ?? '归档失败') // i18n-allow: 回给 AI 的工具结果
    return { moved: r.moved, failed: r.failed }
  }

  throw new Error(`未知工具：${tool}`) // i18n-allow: 回给 AI 的工具结果
}
