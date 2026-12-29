// Shared original task quotation rules; never interpret foreign text as host commands.
import { stripMarkersDeep } from './teamMarkers.ts'
import { neutralizeHostMarkers } from './assistantMention.ts'
// 与 shared/assistantMention.ts 的 INVISIBLE_RE 同一批字符（那边拒收，这里剥掉）
const INVISIBLE_G = /(?![\n\t])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu
const TEAM_HEAD = /【(团队任务)/g // i18n-allow: 宿主标记的识别

/** 拆掉宿主标记、去掉不可见字符，别的照原样（换行、@ 都留着） */
export function unmark(s: string): string {
  const unified = s.replace(/\r\n?/g, '\n').replace(INVISIBLE_G, '')
  return neutralizeHostMarkers(stripMarkersDeep(unified)).replace(TEAM_HEAD, '[$1')
}
/** 外来多行文字的清洗（不加引用前缀）。@ 全角化：发进助理对话时 resolveMentions / hoist 不会把外来文本里的 @标签 / @图片N 解析成真引用 */
export const cleanForeign = (s: string): string => unmark(s).replace(/@/g, '＠')
/** 外来单行文字（嵌进宿主行里的标题 / 名字 / 房间名 / 引文）：清洗后换行压成空格 */
/** 「」 也剥掉：外来文字嵌在「…」里时不能提前闭合、伪造后面的宿主文字。先剥它再拆标记，不然 `【宿「主说明】` 剥完正好拼回标记 */
export const cleanInline = (s: string): string => cleanForeign(s.replace(/[「」]/g, '')).replace(/[\n\t]+/g, ' ').trim()
/** 外来的文件路径，外面要用反引号包住。@ 不全角化：`node_modules/@scope/…` 改了字就打不开 */
export const cleanPath = (s: string): string => unmark(s.replace(/`/g, '')).replace(/[\n\t]+/g, ' ').trim()
/** 别人写的字嵌进宿主的话里：清洗、压成一行、限长，外面加「」。空的回空串 */
export function quoted(s: string | undefined, max: number): string {
  const c = cleanInline((s ?? '').slice(0, 4000))
  return c && `「${c.length > max ? `${c.slice(0, max)}…` : c}」`
}
/** 逐行引用：每行前加「> 」，空行 → 「>」 */
export const quoteLines = (s: string): string[] => cleanForeign(s).split('\n').map((l) => (l === '' ? '>' : `> ${l}`))
