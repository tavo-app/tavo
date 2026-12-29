// 辞典 chip：输入框上方那一行「这条消息要带的提示词」。
//
// 为什么要有它：辞典里一条词条的提示词有 200–350 字。直接塞进输入框，
// 用户自己打的那句话被淹没在里面，也没法再撤掉。所以输入框里只放一个名字，
// **发送的一刻才在消息末尾附上定义**——正文还是用户那句话，模型在末尾查到「@防抖」指的是哪条指令。
//
// 终端那条路不走 chip：终端是一条字节流，没有 DOM，插进去的只能是纯文本
// （见 DictView.insert）。那边本来也就是「把提示词交给命令行 agent」，全文反而是对的。
import { displayKindOf } from '../../../../shared/attachments.ts'
import { HEAD_ATTACH, HEAD_REF, REF_SEP } from '../../../../shared/refBlock.ts'
import { findRefTokens } from '../../../../shared/refTokens.ts'

export type DictChip = {
  /** 词条 id，用来去重 */
  id: string
  /** 输入框上显示的名字（词条中文名） */
  label: string
  /** 发送时附在消息末尾的完整提示词（或设计系统源码） */
  text: string
  /** 同一条的别名（图片引用的另一种界面语言写法）：正文里写哪个都算引用到它 */
  aliases?: readonly string[]
}

/** 分隔用户自己打的字和末尾的定义段。模型看到这条线就知道下面是引用的定义，不是用户说的话 */
const SEP = REF_SEP
// 抬头原文与「界面认出这段不显示」共用一份常量（shared/refBlock.ts）：改发给模型的字，识别自动跟着变

/** 一条定义：`【@名字】` 换行接内容。名字带 @，和正文里的写法一模一样，模型按名字对上 */
function definition(c: DictChip): string {
  return `【@${c.label}】\n${c.text.trim()}`
}

/** 一次展开的结果。**`usedIds` 是给界面用的** —— 有了它，
 *  chip 行才能把「这条会发」和「这条只是备着」显示成两种样子。
 *  不给的话用户没法知道自己预加载的东西这次到底发没发出去，
 *  而「东西静默地没发出去」是最难自查的一类问题。 */
export interface ExpandedChips {
  /** 真正发给模型的正文 */
  text: string
  /** 这次**实际用到**的 chip id（去重、按出现顺序） */
  usedIds: string[]
}

/**
 * 把输入框里的文字和挂着的 chip 合成真正发出去的内容。
 *
 * ── 2026-10-04 改成「变量」写法（用户：不打碎用户的自然语言，正文只显示名称，在末尾解释名称对应什么）──
 * 原来（2026-09-02 起）是把正文里的 `@名字` **原地替换**成整段提示词 —— 一句「按 @文案风格 改写下面这段」
 * 会被 300 字的提示词从中间切开，用户的话读不通，模型也分不清哪句是用户说的。
 * 现在像编程里的变量：**正文原样不动**，`@名字` 留在原处；末尾一条分隔线之后逐条写「【@名字】+ 内容」。
 *
 * 发不发仍由正文里的 @ 决定：**只定义被 @ 到的**，预加载了没 @ 的不发（预加载只是「让它可被 @」）。
 * 定义按正文里**第一次出现的顺序**排，同一个名字 @ 两次只定义一次。
 *
 * **一个都没 @ 时退回兜底**：挂着的全部列进末尾（标明「正文没有直接点名」）。用户点辞典条目、
 * 直接打字发送这条老路子还在，静默什么都不发是最难自查的一种「东西不见了」。
 *
 * 只有空文本没有 chip 时才返回空串 —— 调用方拿它判断「能不能发」，
 * 所以**挂了 chip 没打字也必须能发**（用户就想让模型照着这条提示词做），这时只发定义、不带分隔线。
 * fallback=false 仅供界面标注正文引用；发送始终使用默认的兼容附带规则。
 */
export function expandChips(text: string, chips: readonly DictChip[], fallback = true, refOnly: readonly DictChip[] = []): ExpandedChips {
  const body = text.trim()

  // 正文里哪些是引用：和输入框 / 气泡的芯片同一份规则（shared/refTokens.ts）。refOnly（2026-10-28 图片 @引用）也在这里认名字，
  // 但只在被 @ 到时才定义，绝不进下面的兜底——图片本来就以路径前缀的方式随消息发出，兜底再列一遍等于每条带图消息都多出一段
  const names = [...chips, ...refOnly].flatMap((c) => [c.label, ...(c.aliases ?? [])].map((label) => ({ raw: '@' + label, label, chip: c })))
  // 定义按「正文里写的那个名字」列：同一张图写了两种语言的名字，两个名字都要有着落
  const named = new Map<string, DictChip>()
  const used: string[] = []
  for (const { ref } of findRefTokens(body, names)) {
    if (!used.includes(ref.chip.id)) used.push(ref.chip.id)
    if (!named.has(ref.label)) named.set(ref.label, { ...ref.chip, label: ref.label })
  }

  const withDefs = (defs: DictChip[], head: string): string => {
    const list = defs.filter((c) => c.text.trim()).map(definition)
    if (!list.length) return body
    const block = list.join('\n\n')
    return body ? `${body}${SEP}${head}\n\n${block}` : block
  }

  if (used.length > 0) return { text: withDefs([...named.values()], HEAD_REF), usedIds: used }
  if (!fallback) return { text: body, usedIds: [] }

  // 兜底：一个都没引用 → 挂着的全部列进末尾
  const live = chips.filter((c) => c.text.trim())
  if (!live.length) return { text: body, usedIds: [] }
  return { text: withDefs(live, HEAD_ATTACH), usedIds: live.map((c) => c.id) }
}

/**
 * 加一个 chip。**同一个词条只挂一次** —— 重复点同一条时不该攒出两份相同的提示词，
 * 那既浪费上下文又会让模型以为要做两遍。
 *
 * 设计引用允许切换范围：同一设计更新内容，不叠加相互冲突的范围。
 * 普通词条或内容未变时返回原数组，保持去重语义。
 */
export function addChip(chips: readonly DictChip[], chip: DictChip): DictChip[] {
  const existing = chips.find((c) => c.id === chip.id)
  if (existing) {
    if (chip.id.startsWith('design:') && (existing.text !== chip.text || existing.label !== chip.label)) {
      return chips.map((c) => c.id === chip.id ? chip : c)
    }
    return chips as DictChip[]
  }
  return [...chips, chip]
}

export function dropChip(chips: readonly DictChip[], id: string): DictChip[] {
  return chips.filter((c) => c.id !== id)
}

/** 托盘里辞典类芯片的图标种类：粘贴长文本芯片（pasteChip 生成，id 以 paste: 开头）= paste，其余（辞典 / 设计系统引用）= dict */
export function chipIconKind(c: DictChip): 'paste' | 'dict' {
  return c.id.startsWith('paste:') ? 'paste' : 'dict'
}

/** 托盘里附件芯片的图标种类：与气泡下的附件图标同一个判定（displayKindOf：扩展名 / 显式 kind；'other' 等于没给） */
export function attachChipIconKind(a: { name: string; kind: string }): 'image' | 'file' {
  return displayKindOf(a.name, a.kind === 'other' ? undefined : a.kind)
}
