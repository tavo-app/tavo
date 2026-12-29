// 说完一句，去掉口语（2026-12-28）：语气词、句首口头禅、口吃重复。只有规则，不调模型。
//
// **宁可漏，不可错**：删了会不会变意思拿不准的，一律不动。所以
//   · 重复只认下面列出的词 —— 「看看」「研究研究方法」「很多很多」都是正常话；
//   · 「那个」只在后面有「把 …」「我想问」这种另有所指的说法时才算口头禅，「那个不要了」「那个帮我删掉」说的是真东西；
//   · 改口（「3 点不是 4 点」）不管：猜错就把意思改反了；
//   · 整句只有一个「嗯」是在答应，留着。

const ONLY_FILLER = /^[\s，。！？、；：…,.!?;:]*(?:[嗯呃额唔]|\b(?:u+m+|u+h+|e+r+m+)\b|[\s，。！？、；：…,.!?;:])*$/iu // i18n-allow: 识别口语的规则，不是界面文案
const EDGE = '(^|[，。！？、；：…,.!?;:\\s])' // i18n-allow: 标点表
// 「呃逆」是个词；「嗯？」是在问
const ZH_ALONE = new RegExp(`${EDGE}(?:[嗯呃]+|额+(?=[，、…]|\\.{3}|[。！；]))(?![？?逆])(?:[，,、…]|\\.{3})*\\s*`, 'gu') // i18n-allow: 识别口语的规则
// 「画呃画」去掉会连成「画画」：前后是同一个字就留着
const ZH_INSIDE = /(?<!(.))[嗯呃]+|(?<=(.))[嗯呃]+(?![？?逆嗯呃]|\2)/gu // i18n-allow: 识别口语的规则
// 大写的 UM / ER 多半是缩写；uh-huh 是在答应
const EN_FILLER = /(^|[\s，,])(?:[Uu]m+|[Uu]h+|[Ee]rm+)(?![\w-])[,，…]?\s*/gu

// 句首（或上一句刚完）
const HEAD = '(^|[。！？；!?;]\\s*)' // i18n-allow: 标点表
const HEADS = [
  new RegExp(`${HEAD}那个[，,、]?\\s*(?=(?:你|请|麻烦|先|再|就|帮|我|给){0,6}把|(?:我)?想?问(?:一下|你)|怎么说呢)`, 'gu'), // i18n-allow: 识别口语的规则
  // 「就是说他不同意？」是在确认，「就是说得太快」不是口头禅
  new RegExp(`${HEAD}就是说(?!得|的|明|话|法|服|过|了|到)[，,、]?\\s*(?=[^。！？!?]{2,}(?:[。！!]|$))(?![^。！？!?]*(?:吗|吧|么|呢)(?:[。！!]|$))`, 'gu'), // i18n-allow: 识别口语的规则
  new RegExp(`${HEAD}怎么说呢[，,、]\\s*`, 'gu') // i18n-allow: 识别口语的规则
]
const EN_HEAD = /(^|[.!?]\s+)I mean,\s*/gu

// 说重了也只有一个意思的词。动词、形容词不进（会撞上「研究研究」「好的好的」）；「什么什么」「我想我想清楚了」也不行
const TWICE = '这个|那个|就是|就是说|然后|我们|你们|他们|帮我|给我|你帮我|我觉得|因为|所以|但是|如果|能不能|是不是|有没有|把这个|把那个|我的|你的|他的|她的|它的' // i18n-allow: 识别口语的词表
const ZH_TWICE = new RegExp(`(${TWICE.split('|').sort((a, b) => b.length - a.length).join('|')})(?:[，,、\\s]*\\1)+(?=[\\p{L}\\p{N}])`, 'gu')
// 「给我我去传」「看着你，你做完」是两个分句各一个：我 / 你只认句首的
const ZH_ONE = /(?<=^|[，。！？；,.!?;]\s*)(我|你)(?:[，,、]?\1)+(?=\p{L})|(?<![刹])(这|那)\2+(?=个|些|边|里|样|种)/gu // i18n-allow: 识别口语的规则
const EN_TWICE = /\b(the|we|I|and)(?:,?\s+\1)+\b(?=\s+\w)/gu
// 半句说完又从头说：后一遍还有下文才算
const AGAIN = /(^|[，。！？；,.!?;]\s*)([^，。！？；,.!?;\d]{5,30})[，,]\s*(?=\2[\p{L}\p{N}])/gu // i18n-allow: 标点表

/** 只收拾删字留下的空标点；原来就以逗号结尾的保持原样 */
function tidyMarks(s: string, open: boolean): string {
  return s
    .replace(/[，,、]+\s*(?=[。！？；!?;]|\.(?!\w)|$)/gu, (m, at: number) => (open && at + m.length === s.length ? m : '')) // i18n-allow: 标点表
    .replace(/([，,、])\s*[，,、]+/gu, '$1') // i18n-allow: 标点表
    .replace(/([。！？])[。]+/gu, '$1') // i18n-allow: 标点表
    .replace(/^[\s，,、。；;]+/u, '') // i18n-allow: 标点表
    .replace(/ {2,}/g, ' ')
}

export function cleanSpeech(said: string): string {
  if (ONLY_FILLER.test(said)) return said
  let s = said.replace(ZH_ALONE, '$1').replace(ZH_INSIDE, '').replace(EN_FILLER, '$1')
  s = s.replace(ZH_ONE, '$1$2').replace(ZH_TWICE, '$1').replace(EN_TWICE, '$1').replace(AGAIN, '$1')
  for (const head of HEADS) s = s.replace(head, '$1')
  s = s.replace(EN_HEAD, '$1')
  if (s === said) return said
  s = tidyMarks(s, /[，,、]\s*$/u.test(said)) // i18n-allow: 标点表
  // 英文句首的词删掉了：新的句首补成大写
  if (/^[A-Z]/.test(said) && !said.startsWith(s.slice(0, 2))) s = s.replace(/^[a-z]/, (c) => c.toUpperCase())
  return s.trim() ? s : said
}
