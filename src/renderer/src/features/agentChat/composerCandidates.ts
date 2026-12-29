// Renderer-only candidate contract. No transport commands, IO or store mutations here.
import {legacyCardAction} from '../projectBot/collaborationRoute.ts'
import type { DictChip } from './chips.ts'
import { t } from '../../i18n.ts'
import type { CliCapabilities } from '../../../../shared/agentChat.ts'
import { parseTeamCommand } from '../../../../shared/teamCommand.ts'
import { mentionLabelsOf, type MentionChat } from '../../../../shared/assistantMention.ts'
import type { CloudMachineView } from '../../../../shared/cloudMachines.ts'
import type { AgentRole } from '../../../../shared/types.ts'
import { roleNames } from '../../../../shared/roleMentions.ts'
import { roleText } from '../../roleText.ts'
import { machineDimKey, machineStatusKey } from './machineRefModel.ts'
export type Category = 'all' | 'dict' | 'file' | 'folder' | 'skill' | 'plugin' | 'app' | 'browser' | 'common' | 'native' | 'chat' | 'machine' | 'role'
export function categoryLabel(c:Category):string { return t(`chat.cat.${c}` as const) }
export interface Candidate { /** 存档角色（Bot 对话的 @）：行首画它自己的头像 */ role?:AgentRole; id:string; category:Exclude<Category,'all'>; name:string; description:string; insert:string; /** 机器候选：这台此刻不是在线（词条 key，写原因）。只标灰、**仍可插入**——@ 的意思是「这条消息里 AI 可以用这几台」，能不能跑由主进程那一轮定 */ dim?:string; /** 助理的 @ 候选：这条对应的画布对话 */ chat?:MentionChat; /** 助理 @ 的下钻行（空间 / 项目）：选中 = 进入下一级，不往输入框插字 */ nav?:{kind:'space'|'project';key:string;childCount:number;count:number;attention:'needsYou'|'running'|null;running:number}; /** 置顶的「画布上选中」那一行 */ pinned?:boolean; aliases?:string[]; chip?:DictChip; preloaded?:boolean; /** 词典键（chat.*），由 SlashPicker 渲染时翻译 */ disabled?:string; imagePath?:string; /** 插件 / 应用候选：画它自己的 logo 用（2026-11-19）。name 是插件 name（认自家 logo 与品牌 logo），其余同 PluginInfo */ plugin?:{name:string;displayName:string;iconDataUrl?:string;brandColor?:string;eas?:boolean}; /** 选中 = 把这个插件接进当前对话（并打开它的面板），而不只是往输入框插一句话（2026-10-13） */ attachPluginId?:string; /** 没有工具、只有面板的插件（应用）：仅用于提示文案（「打开面板」）；选中同样走接入（P2：纯面板应用也进已接列表，范围裁决 2） */ panelOnly?:boolean; /** 已接插件的 @ 行：选中 = 打开 / 切到它的面板（Task 13 起是页签），不再接一遍 */ openPluginId?:string }
/** strict：旧规则也会触发（@ 在行首 / 空白 / 标点之后；/ 是整段输入的开头且光标后没有内容）。
 *  放宽出来的触发（@ 紧贴着字、句中的 /）没有候选时不弹框，免得邮箱、路径、网址一敲就跳菜单；有候选才弹。 */
export interface Trigger {mode:'@'|'/';query:string;start:number;end:number;strict:boolean}
/** known：整段开头能用的命令名（宿主的 + 对方报的）。名字可以带空格、带斜杠（`model list`、`git/commit`）：敲到一半时整段都是查询，
 *  从开头的 / 算一个触发，不当成句中的 / 或别的词；已经敲成一条完整命令再跟空白 = 在写参数了，不弹 */
export function triggerAt(text:string, caret:number, end=caret, known:readonly string[]=[]):Trigger|null {
  if(caret!==end) return null
  const before=text.slice(0,caret)
  const typed=before.slice(1).toLowerCase()
  if(before[0]==='/'&&/[\s/]/.test(typed)&&!/\S/.test(text.slice(caret))){
    const names=known.map(n=>n.toLowerCase())
    if(names.some(n=>n.startsWith(typed))&&!(/\s$/.test(typed)&&names.includes(typed.trimEnd()))) return {mode:'/',query:before.slice(1),start:0,end:caret,strict:true}
  }
  // @ 优先：@ 到光标之间没有空白、没有第二个 @ 就算。query 里可以带 /（文件路径要靠它）
  const at=/@([^\s@]*)$/.exec(before)
  if(at){
    const start=caret-at[1].length-1
    return {mode:'@',query:at[1],start,end:caret,strict:start===0||/[\s（(，,。:：]/.test(before[start-1])}
  }
  const sl=/\/([^\s/@]*)$/.exec(before)
  if(!sl) return null
  const start=caret-sl[1].length-1
  // 网址里的 `://`、`//` 不是在叫菜单
  if(start>0&&/[:/]/.test(before[start-1])) return null
  return {mode:'/',query:sl[1],start,end:caret,strict:start===0&&!/\S/.test(text.slice(caret))}
}
/** 菜单要不要真的摆出来。严格触发（旧规则也会触发的）照旧；放宽出来的触发只在有候选时弹，
 *  而且放宽的 / 要至少敲了一个字（句中的 `/` 本身很常见：路径、分数、「和/或」） */
export function pickerOpens(tr:Trigger|null, hitCount:number):boolean {
  if(!tr) return false
  return tr.strict||(hitCount>0&&(tr.mode==='@'||tr.query.length>0))
}
/** Esc 记下的是「哪个触发」（模式 + 起点）：同一个触发之后接着敲字不再弹，删掉 / 另起一个才会再弹 */
export interface Dismissed {mode:'@'|'/';start:number}
/** 后台刷新回来、候选变了（正文没变、用户也没动高亮）：高亮跟着「原来选中的那一个候选」走，别停在原下标上换了人。
 *  返回新下标；原来选中的候选不在了（或本来没选中）返回 null，由调用方保持原样。（2026-11-25，R6） */
export function followSelection(prevId:string|undefined, hits:readonly {id:string}[]):number|null {
  if(prevId===undefined) return null
  const j=hits.findIndex(h=>h.id===prevId)
  return j<0?null:j
}
export function isDismissed(tr:Trigger|null, d:Dismissed|null):boolean {
  return !!tr&&!!d&&d.mode===tr.mode&&d.start===tr.start
}
export function insertCandidate(text:string,t:Trigger,c:Candidate):{text:string;caret:number} {
  // 紧跟在英文 / 数字后面选中：补一个空格，不然会被当成邮箱那种写法（shared/refTokens.ts），插进去的引用不成立
  const value=(c.insert.startsWith('@')&&/[A-Za-z0-9_]/.test(text[t.start-1]??'')?' ':'')+c.insert
  const suffix=text.slice(t.end)
  const space=/^\s/.test(suffix)?'':' '
  return {text:text.slice(0,t.start)+value+space+suffix,caret:t.start+value.length+space.length}
}
export function filterCandidates(all:readonly Candidate[],query:string,category:Category):Candidate[] {
  const q=query.trim().toLowerCase()
  return all.filter(c=>category==='all'||c.category===category).map((c,i)=>{
    const fields=[c.name,...c.aliases??[]].map(s=>s.toLowerCase())
    const score=!q?0:fields.some(s=>s.startsWith(q))?0:fields.some(s=>s.includes(q))?1:(c.description||'').toLowerCase().includes(q)?2:3
    return {c,score,i}
  }).filter(x=>x.score<3).sort((a,b)=>a.score-b.score||Number(!!b.c.preloaded)-Number(!!a.c.preloaded)||a.i-b.i).map(x=>x.c)
}
export interface DictEntry {id:string;zh:string;en:string;keywords:string[];prompt?:string;logic:string}
export function dictCandidates(chips:readonly DictChip[],terms:readonly DictEntry[]):Candidate[] {
  const byId=new Map(terms.map(t=>[t.id,t]))
  const ids=new Set(chips.map(c=>c.id))
  const make=(chip:DictChip,preloaded:boolean,t?:DictEntry):Candidate=>({id:`dict:${chip.id}`,category:'dict',name:chip.label,description:t?.en||chip.text,aliases:t?[t.en,...t.keywords]:[],insert:`@${chip.label}`,chip,preloaded})
  return [...chips.map(c=>make(c,true,byId.get(c.id))),...[...byId.values()].filter(t=>!ids.has(t.id)).map(t=>make({id:t.id,label:t.zh,text:t.prompt||t.logic||t.en},false,t))]
}
export function commandCandidates(available:{model:boolean;effort:boolean;compact:boolean}):Candidate[] {
  return [...(legacyCardAction(false)==='open-bot'?[]:[teamCandidate(t('chat.cmd.team'))]),...commandList(available)]
}
/** Bot 对话输入框的斜杠菜单：只有「协作」 */
export const botCommandCandidates=():Candidate[]=>[teamCandidate(t('botInspector.slashHint'))]
/** /协作（中文界面）· /team（英文界面）：两种写法都认（shared/teamCommand.ts），候选只显示当前语言那个，别名带上另一个 */
function teamCandidate(description:string):Candidate {
  return {id:'common:team',category:'common',name:t('chat.cmd.teamName'),description,insert:`/${t('chat.cmd.teamName')}`,aliases:['协作','team']} // i18n-allow: 命令别名字面量，中英都认
}
/** 只列几条命令的菜单（Bot 对话）：/ 只认整段开头的，句中的不是在叫它；at = @ 也有自己的候选（角色、创作参考、文件） */
export function commandTriggerAt(text:string, caret:number, end:number, known:readonly string[], at=false):Trigger|null {
  const tr=triggerAt(text,caret,end,known)
  if(at&&tr?.mode==='@') return tr
  return tr?.mode==='/'&&tr.strict?tr:null
}
function commandList(available:{model:boolean;effort:boolean;compact:boolean}):Candidate[] {
  return [ ['mention',t('chat.cmd.mention')],...(available.model?[['model',t('chat.cmd.model')]]:[]),...(available.effort?[['effort',t('chat.cmd.effort')]]:[]),...(available.compact?[['compact',t('chat.cmd.compact')]]:[]) ].map(([name,description])=>({id:`common:${name}`,category:'common',name,description,insert:`/${name}`}))
}
// 原生命令描述：adapter 给的是中文兜底，词典里有的名字走词典（中英文界面都对）
const NATIVE_DESC_KEYS = {
  'context': 'chat.native.context',
  'cost': 'chat.native.cost',
  'usage': 'chat.native.usage',
  'mcp': 'chat.native.mcp',
  'clear': 'chat.native.clear',
  'goal': 'chat.native.goal',
  'recap': 'chat.native.recap',
  'rename': 'chat.native.rename',
  'autocompact': 'chat.native.autocompact',
  'config': 'chat.native.config',
  'reload-skills': 'chat.native.reload-skills',
  'list-agents': 'chat.native.list-agents',
} as const
const inDict=(name:string):name is keyof typeof NATIVE_DESC_KEYS=>Object.hasOwn(NATIVE_DESC_KEYS,name)
/** 原生命令 → 候选。`from:'agent'` 是对方在会话里自己报的（shared/chatReduce.ts）：说明用它自己的，不查我们的词典（它的 /clear 未必是我们说的那个意思）；
 *  两种不列，宿主的为准：和宿主眼下真给的命令同名（含别名，不分大小写 —— 同 filterCandidates）；发送时会被宿主截走、到不了对方那里的 ——
 *  `/team xxx`、`/协作 xxx` 是按首词截的（shared/teamCommand.ts）。`/model`、`/compact` 这几个宿主只认光秃秃的一条（shared/hostCommands.ts），
 *  所以对方的 `model list` 照列。adapter 静态清单里的是我们自己核过的，不参与 */
export function nativeCandidates(native:NonNullable<CliCapabilities['nativeSlash']>,host:readonly Candidate[]):Candidate[] {
  const names=new Set(host.flatMap(c=>[c.name,...c.aliases??[]]).map(s=>s.toLowerCase()))
  const taken=(name:string):boolean=>names.has(name.toLowerCase())||parseTeamCommand(`/${name}`)!==null
  return native.filter(c=>c.from!=='agent'||!taken(c.name)).map(c=>({id:`native:${c.name}`,category:'native',name:c.name,
    description:c.from!=='agent'&&inDict(c.name)?t(NATIVE_DESC_KEYS[c.name]):c.description,insert:`/${c.name}`}))
}
/** 提示框（@ / 斜杠候选、设置、发送预览、引用预览）对齐的是**整个输入框**，不是里面的文字区或某个小按钮：
 *  输入框通栏 / 变宽时，它们跟着同宽同左缘（2026-10-13）。找不到输入框（别处复用）就退回传入的元素。 */
export const composerFrameOf = (el: Element): Element => el.closest('.ac-composer-box, .ac-input-wrap') ?? el

/** tall：高度上限超过 420 的弹层怎么摆。'top'（默认，模型设置）顶到窗口上沿、用整个窗口的高；
 *  'anchored'（选角色弹层）仍然贴着输入框，放不下就按那一侧的空间封顶、里面自己滚 */
export function popupPosition(r:{left:number;right:number;top:number;bottom:number;width:number;height:number},vw:number,vh:number,cap=420,minWidth=420,tall:'top'|'anchored'='top'):{left:number;width:number;top?:number;bottom?:number;maxHeight:number}|null {
  if(r.width<10||r.height<5||r.bottom<0||r.top>vh||r.right<0||r.left>vw) return null
  const width=Math.min(Math.max(minWidth,r.width),vw-16)
  const above=r.top-12,below=vh-r.bottom-12
  // 朝上开的门槛：通用弹层封顶 420，上方有 340 就够看；贴着输入框的高弹层（角色弹层，封顶 560）要上方放得下整个封顶高度才朝上，
  // 否则哪边大往哪边开 —— 不然上方只有 348、下方有 600 时会朝上开、在 348 里滚
  const up=tall==='anchored'?above>=cap||above>=below:above>=340||above>below
  const room=Math.max(0,up?above:below)
  if(cap>420&&tall==='top') return {left:Math.max(8,Math.min(r.left,vw-width-8)),width,top:8,maxHeight:Math.min(cap,vh-16)}
  if(room<100) return null
  return {left:Math.max(8,Math.min(r.left,vw-width-8)),width,...(up?{bottom:vh-r.top+6}:{top:r.bottom+6}),maxHeight:Math.min(cap,room)}
}

/** 助理的 @ 候选：画布上的对话。名字用唯一标签（同名自动补项目名 / 序号），说明是最近一次提问（没有就项目名）；顺序就是传入顺序（弹层打开那一刻排好、不随实时活动跳行） */
export function chatCandidates(chats: readonly MentionChat[]): Candidate[] {
  const labels = mentionLabelsOf(chats)
  return chats.map((chat) => {
    const label = labels.get(chat.nodeId)!
    return { id: 'chat:' + chat.nodeId, category: 'chat' as const, name: label, description: chat.ask || chat.projectName || '', insert: '@' + label, aliases: [chat.name, chat.space ?? '', chat.projectName ?? '', chat.ask ?? ''].filter(Boolean), chat }
  })
}

/** @ 里的机器：按显示名插入（和 shared 的 machineMentions 同一个口径）。档案读不了的没有显示名，没法被 @，不列。
 *  不在线的（连不上 / 没检查 / 已停用）也列、也能插入，只是标灰并写明原因 */
export function machineCandidates(views: readonly CloudMachineView[]): Candidate[] {
  const seen = new Set<string>()
  return views.flatMap((v): Candidate[] => {
    const m = v.machine
    if (!m || seen.has(m.name)) return []
    seen.add(m.name)
    const dim = machineDimKey(v)
    return [{ id: 'machine:' + v.id, category: 'machine', name: m.name, description: t(dim ?? machineStatusKey(v)), insert: '@' + m.name, aliases: [v.id, m.transport.alias], ...(dim ? { dim } : {}) }]
  })
}

/** Bot 对话 @ 里的存档角色。同名的只列一个，自建的优先 —— 和 shared/roleMentions.ts 认人的口径一致，列出来的就是点得中的 */
export function roleCandidates(roles: readonly AgentRole[]): Candidate[] {
  const seen = new Set<string>()
  return [...roles.filter((r) => !r.builtin), ...roles.filter((r) => r.builtin)].flatMap((role): Candidate[] => {
    const name = roleText(role, 'name').trim()
    if (!name || seen.has(name)) return []
    seen.add(name)
    return [{ id: 'role:' + role.id, category: 'role', name, description: roleText(role, 'desc') || roleText(role, 'when'), insert: '@' + name, aliases: roleNames(role), role }]
  })
}
