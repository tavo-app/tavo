/** Mask *source material*, preserving UTF-16 offsets. A role request inside a quotation, pasted
 * code or Markdown blockquote is not the user's commission. Unclosed fences/quotes run to EOF. */
const quoted=/^ *>[^\n]*|`{3}[\s\S]*?(?:`{3}|$)|`[^`\n]*(?:`|$)|“[^”]*(?:”|$)|「[^」]*(?:」|$)|『[^』]*(?:』|$)|"[^"\n]*(?:"|$)|(?<![\p{L}\d])['‘][^'’\n]+(?:['’]|$)/gmu
export const maskUserMaterial=(s:string)=>s.replace(quoted,q=>' '.repeat(q.length))
export const delegationStop=/(?:不(?:要|用|必|再|需要)|别|无需|禁止)\s*(?:再|另)?(?:派工|分工|委派|派人|协作|开工|启动岗位)|(?:只|先)(?:想)?(?:聊聊|讨论|解释)|(?:先暂停|先停下|换个话题)|\b(?:(?:do not|don['’]t|never|no need to)\s+(?:delegate|dispatch|assign|start|restart)|no (?:workers?|delegation)|just (?:discuss|explain|answer)|change (?:the )?subject)\b/iu
export const delegationHypothetical=/(?:假如|假设|如果.{0,22}(?:意味着|什么意思))|^\s*(?:(?:please |can you |could you )?explain|what (?:if|does|is the difference)|suppose|if i (?:ask|asked)|explain (?:how|why)|what would)\b/iu

/** 软提示：这句话「像是」要 Bot 自己做、别派人。**高召回、宁多认不漏**——命中只会让这一份提案多点一次确认
 *  （即使有授权租约也不自动开跑），不会拒绝提案；硬停仍由上面的 delegationStop 高精度负责。
 *  三类线索，任一命中即 true：
 *   1. 中文「你 / 您(来)自己」；
 *   2. 英文 yourself / by yourself / on your own；
 *   3. 短窗口（中文 ≤6 字、英文 ≤4 词，不跨标点）内「否定类词 + 派人动词」，如 不找别人、没让写手、别交给、won't ask、rather than have、no need to involve。
 *  正文里的纯正向派工（请写手起草，再让验官核验 / Have the writer draft it）没有这三类线索，不会命中。
 *  线性：入口先把非换行空白压成一个空格；窗口全部有界，没有相邻的可变长量词。 */
const selfZhHint=/[你您](?:们)?(?:来|去|再|先|就)?自己/u
const selfEnHint=/\b(?:yourself|on your own)\b/iu
const negZhHint=String.raw`(?:不需要|不用|不要|不必|不能|不许|不想|不会|没必要|严禁|禁止|无须|无需|用不着|不|别|没|甭|莫)`
const handZhHint=String.raw`(?:找|叫|请|让|交给|派|发给|转给)`
const gapZhHint=String.raw`[^\n，。,.;；！？!?]{0,6}?`
const negHandZhHint=new RegExp(negZhHint+gapZhHint+handZhHint,'u')
const negEnHint=String.raw`(?:won['’]t|wouldn['’]t|shouldn['’]t|can['’]t|cannot|don['’]t|do not|never|no need|not|rather than|rather not|without)`
const handEnHint=String.raw`(?:ask|involve|hand|have|let|send|bring in|assign|delegate|pass|give|get)`
// 英文窗口：否定词后最多 4 个词再接派人动词（词与词之间恰好一个空格，入口已压缩空白）。
const negHandEnHint=new RegExp(String.raw`\b${negEnHint} (?:[^\s,.;!?]+ ){0,4}?${handEnHint}\b`,'iu')
export function hintsSelfOnly(text:string):boolean{
 const t=text.replace(/[^\S\n]+/gu,' ')
 return selfZhHint.test(t)||selfEnHint.test(t)||negHandZhHint.test(t)||negHandEnHint.test(t)
}
