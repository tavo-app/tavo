import { t as tr } from '../../i18n.ts'
import { safeChatImages, chatImageName, MAX_HISTORY_IMAGE_CHARS } from '../../../../shared/chatImages.ts'
// 聊天记录落盘前的裁剪。
// 2026-09-14 起这只是**发给主进程的窗口**：磁盘上按 seq 并集保留全量（见 shared/historyArchive.ts），
// 这里的额度只决定一次传多少、以及界面读回多少，不再决定磁盘留多少。
//
// 为什么要裁：一次长对话的 turns 里，绝大部分体积在两个地方 ——
//   · `exec.output`：一条 npm test 的输出就能上百 KB，而回看历史时只需要看个开头
//   · `images[].url`：那是给界面预览用的缩略图 URL，可能是 data: URI（几百 KB 一张）
// 原样落盘的话，几十个 agent 节点各存一份，很快就是几百 MB。
// 这个仓库在终端 scrollback 上已经吃过一次同样的亏（75MB/终端）。
//
// **路径留着、URL 丢掉**：`path` 是磁盘上的真实位置，恢复时按它重新生成预览 URL 即可；
// URL 是运行时产物，存了也没有意义（下次进程的 easfile 协议地址不一定一样）。
//
// 纯函数、不引 electron/react，node --test 直接跑。

import { CREATED_CAP } from '../../../../shared/turnOutputOps.ts'
import { trimChanges } from '../../../../shared/execChanges.ts'
import { cleanSentRefs } from '../../../../shared/sentRef.ts'
import type { Turn } from './reduce'

/** 保留最近多少个 **assistant** 轮次。**按轮不按字节** —— 字节裁剪会把一轮切成半截，
 *  读起来比没有更糟；40 轮足够回看「上次聊到哪」，那正是这个功能的目的。
 *
 *  **提问不占这个预算**，见 MAX_USER_TURNS。 */
export const MAX_TURNS = 40

/** 提问最多留多少条。
 *
 *  为什么提问要单独算额度：**一次提问要 6–39 段回答（2026-09-01 实测盘上 4 份含提问的记录：
 *  5.7 / 9.0 / 19.0 / 39.0，合计 user 13 : assistant 147）。
 *  原来 40 轮的预算是两者共用的，于是一份记录里常常只装得下一两条提问——
 *  实测最新的 4 份分别只有 1/2/4/6 条（更早的 21 份一条都没有，那是另一个已修的
 *  bug：落盘存的是归约器原始输出，里面从来没有 user 轮次）。
 *
 *  后果不只是「看不到自己问过什么」：**吸顶路标挂在 user 轮次上**
 *  （MessageList.tsx 的哨兵），没有 user 轮次就没有路标，滚一整屏答案顶上空空如也。
 *
 *  提问的体积可以忽略——一句话 vs 一个带 execs 的 assistant 轮次（2.5–25KB），
 *  60 条提问加起来也就十几 KB，所以给它一条独立的、宽得多的额度。 */
export const MAX_USER_TURNS = 60

/** 单条命令输出保留多少字符。回看历史时要的是「跑过什么、成没成」，
 *  不是完整日志 —— 真要看细节的人会去终端里重跑。 */
export const MAX_EXEC_OUTPUT = 1200

/**
 * 挑出要落盘的那些轮次的下标（升序）。
 *
 * **两条独立额度，从后往前各扣各的**：assistant 轮次扣 MAX_TURNS，user 轮次扣
 * MAX_USER_TURNS。额度用完的那一类继续往前扫时直接跳过，另一类照常收。
 *
 * 所以结果**可能不连续**：最早那几个提问会连成一串出现在开头、它们的答案不在了。
 * 这是有意的，而且跟内存里的形状一致——归约器 trimTurns() 砍掉的区间里那些提问，
 * 在 mergeUserMessages 里同样被 `max(0, …)` 收拢到开头。两边同构，
 * 重开前后看到的东西才是连续的。
 */
function keepIndexes(turns: readonly Turn[]): number[] {
  const keep: number[] = []
  let asst = 0
  let user = 0
  for (let i = turns.length - 1; i >= 0; i--) {
    if (turns[i].role === 'user') {
      if (user >= MAX_USER_TURNS) continue
      user += 1
    } else {
      if (asst >= MAX_TURNS) continue
      asst += 1
    }
    keep.push(i)
  }
  return keep.reverse()
}

function imageBudget() {
  let imageChars = 0
  const keepImages = (value: unknown) => {
    const safe = safeChatImages(value)
    let dropped = Array.isArray(value) && safe.length < value.length
    const images = safe.filter(im => {
      if (chatImageName(im)) return true
      if (imageChars + im.url.length > MAX_HISTORY_IMAGE_CHARS) { dropped = true; return false }
      imageChars += im.url.length
      return true
    })
    return { images, ...(dropped ? { imageNotice: tr('chat.hist.imageInvalid') } : {}) }
  }
  const keepTurnImages = (value: unknown) => {
    const { images, ...rest } = keepImages(value)
    return { returnedImages: images, ...rest }
  }
  return { keepImages, keepTurnImages }
}

/** 落盘前把一份 turns 裁到合理体积。**不改变顺序，也不合并任何轮次。** */
export function trimForSave(turns: readonly Turn[]): Turn[] {
  const { keepImages, keepTurnImages } = imageBudget()
  return keepIndexes(turns).map((i) => turns[i]).map((t) => ({
    role: t.role,
    text: t.text,
    ...(typeof t.unsentText === 'string' ? {unsentText:t.unsentText} : {}),
    // 失败卡片要留着：重开对话还得看得到「这一轮失败了、为什么」（2026-10-07）
    ...(t.failure ? { failure: t.failure } : {}),
    // 征询卡 / 展示卡随历史落盘（2026-10-14）：重开对话还在，已回应的显示结果
    ...(t.cards?.length ? { cards: t.cards.slice(-8) } : {}),
    ...(t.outputs?.length ? { outputs: t.outputs.slice(-30) } : {}),
    ...(t.role === 'assistant' && t.usedPluginIds?.length ? {usedPluginIds:t.usedPluginIds.slice(0,64)} : {}),
    ...(t.modified?.length ? { modified: t.modified.slice(-30) } : {}),
    ...(t.created?.length ? { created: t.created.slice(-CREATED_CAP) } : {}),
    // 序号必须留着：主进程按它把这份窗口并回全量归档（2026-09-14）
    ...(typeof t.seq === 'number' ? { seq: t.seq } : {}),
    ...(t.imageNotice ? { imageNotice: t.imageNotice } : {}),
    ...(t.returnedImages?.length ? keepTurnImages(t.returnedImages) : {}),
    ...(t.waits?.length ? { waits: t.waits.slice(0, 64) } : {}),
    ...(typeof t.at === 'number' ? { at: t.at } : {}),
    ...(typeof t.closedAt === 'number' ? { closedAt: t.closedAt } : {}),
    execs: t.execs.map((e) => ({
      ...(e.roomTaskPrivate === true ? { roomTaskPrivate: true as const } : {}),
      execId: e.execId,
      ...(!e.roomTaskPrivate && e.writePaths?.length ? { writePaths: e.writePaths.slice(0,128) } : {}),
      ...(!e.roomTaskPrivate && e.observedPaths?.length ? { observedPaths: e.observedPaths.slice(0,20) } : {}),
      // 终端命令改文件的 diff：代码变更页要看，不存重开就没了（2026-12-10）。有上限，密钥类文件只留行数
      ...(!e.roomTaskPrivate && e.changes ? { changes: trimChanges(e.changes) } : {}),
      label: e.label,
      detail: e.detail,
      state: e.state,
      // 用时与动作线索（2026-12-22，shared/execTrace.ts）：不存的话重开对话就没有用时了
      ...(typeof e.at === 'number' ? { at: e.at } : {}),
      ...(typeof e.end === 'number' ? { end: e.end } : {}),
      ...(e.hint ? { hint: e.hint } : {}),
      ...(e.inner ? { inner: true as const } : {}),
      ...(e.imageNotice ? { imageNotice: e.imageNotice } : {}),
      ...(e.images?.length ? keepImages(e.images) : {}),
      ...(e.kind ? { kind: e.kind } : {}),
      ...(e.tool ? { tool: e.tool } : {}),
      ...(e.resources?.length ? { resources: e.resources.slice(0, 50) } : {}),
      ...(e.output === undefined
        ? {}
        : {
            output:
              e.output.length > MAX_EXEC_OUTPUT
                ? e.output.slice(0, MAX_EXEC_OUTPUT) + tr('chat.hist.truncated', { n: e.output.length })
                : e.output
          })
    })),
    // url 是运行时产物，不落盘；path 留着，恢复时重新生成预览
    ...(t.images?.length ? { images: t.images.map((i) => ({ path: i.path, url: '' })) } : {}),
    // files 只存元数据（名字 / 大小 / 类别 / 路径 / 原路径 / 是否副本），**白名单逐字段取**：
    // 漏了这一行，附件在保存时静默丢失，重开对话气泡上就没有文件芯片了
    ...(t.files?.length ? { files: t.files.slice(0, 20).map((f) => ({ name: f.name, size: f.size, kind: f.kind, path: f.path, ...(f.srcPath ? { srcPath: f.srcPath } : {}), ...(f.staged ? { staged: true } : {}) })) } : {}),
    // 气泡芯片的引用（文件 / 技能 / 插件…）：同 files，漏了这一行重开对话就变回纯文字
    ...(t.refs?.length ? { refs: cleanSentRefs(t.refs) } : {}),
    // **压缩标记必须留着。** 它不是内容是结构——丢了的话重开之后，
    // 那道「以上内容 agent 已经不记得了」的线就没了，
    // 又回到「界面摆着历史、模型不记得」那个状态（见 contextLostOf 的注释）
    ...(t.compact ? { compact: t.compact } : {}),
    // 团队消息卡（P2）：同属结构，丢了重开对话就看不出 AI 那段验收是在回应谁的交付
    ...(t.dispatches?.length ? { dispatches: t.dispatches } : {}),
    ...(t.team ? { team: t.team } : {})
  }))
}

/**
 * 这份历史，模型还接得回吗。
 *
 * 记录绑在**画布节点**上，模型的记忆绑在 **CLI 的会话 id**（resumeId）上 ——
 * 两者会分家：CLI 那边清理了旧会话、用户换了个 CLI（Claude 的 id Codex 不认）、
 * 或者上次 resume 失败被那条 fallback 清掉过。
 *
 * 那时界面上摆着满屏历史、模型却完全不记得，**人看着历史会以为它记得** ——
 * 比空白更糟，空白至少是诚实的。所以要能判出来并在界面上说明。
 *
 * **宁可漏报也不误报**：历史里没记 resumeId（旧版本写的、或者存得太早、
 * session.ready 还没到）一律当成「接得上」。误报会让人不信任正常的恢复，
 * 而漏报最多是没提示——那正是这个功能上线前的状态。
 */
export function contextLostOf(
  historyResumeId: string | null,
  paneResumeId: string | null | undefined
): boolean {
  if (!historyResumeId) return false
  return historyResumeId !== (paneResumeId || null)
}

/** 读回来的历史里，`state: 'running'` 是**上次退出时卡在半路的那一条**。
 *  原样渲染的话界面上会有一个永远转不完的圈 —— 进程早就没了，不会再有事件来收尾。 */
export function settleOnLoad(turns: readonly Turn[]): Turn[] {
  const { keepImages, keepTurnImages } = imageBudget()
  return turns.map((t) => ({
    ...t,
    // 征询卡同理：读回来还「待回应」的，是上次会话里没点的卡——那段对话已经过去，不能再当活的点（回应会发给一个不记得这张卡的 AI）
    ...(t.cards?.length ? { cards: t.cards.map((c) => (c.status === 'pending' ? { ...c, status: 'expired' as const } : c)) } : {}),
    ...(t.returnedImages?.length ? keepTurnImages(t.returnedImages) : {}),
    execs: t.execs.map(({ roomTaskPrivate, ...e }) => ({
      ...e,
      ...(roomTaskPrivate === true ? { roomTaskPrivate: true as const } : {}),
      ...(e.images?.length ? keepImages(e.images) : {}),
      ...(e.state === 'running' ? { state: 'failed' as const } : {})
    }))
  }))
}

/** Save the first question before any dispatch can outlive its renderer. */
export async function preserveBeforeStart<T>(save:()=>Promise<boolean>,start:()=>Promise<T>):Promise<T>{
 if(!await save())throw Error(tr('chat.hist.saveFail'))
 return start()
}
