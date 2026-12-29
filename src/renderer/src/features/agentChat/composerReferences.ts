import type { Candidate } from './composerCandidates.ts'
import { t } from '../../i18n.ts'
import { chatPathOf } from '../assistant/mentionTree.ts'
import { quotePath } from '../../../../shared/attachments.ts'
import { findRefTokens, imageRefNames } from '../../../../shared/refTokens.ts'
import type { ImageRef } from './imageRefs.ts'
import { mentionLabelsOf, resolveMentions, type MentionChat } from '../../../../shared/assistantMention.ts'
import type { CloudMachineView } from '../../../../shared/cloudMachines.ts'
import type { AgentRole } from '../../../../shared/types.ts'
import { roleMentions } from '../../../../shared/roleMentions.ts'
import { roleText } from '../../roleText.ts'
import { machineMentions } from '../../../../shared/machineMentions.ts'

export type ReferenceKind = 'dict' | 'file' | 'folder' | 'skill' | 'plugin' | 'app' | 'browser' | 'image' | 'chat' | 'machine' | 'role'
export interface ComposerReference {
  id: string
  kind: ReferenceKind
  label: string
  raw: string
  payload: string
  detail: string
  imagePath?: string
  imageUrl?: string
  /** 对话芯片的层级路径（空间 › 项目 › 对话），只做悬停提示；老草稿 / 历史里的芯片没有它也照常显示（芯片以正文 `@标签` 为载体，路径每次按当前目录现算） */
  path?: string
  /** 插件 / 应用引用：插件的 name，芯片据此画它自己的 logo（自家 logo / 品牌 logo）；没有就用通用图标 */
  pluginName?: string
}
export function referenceLabel(kind: ReferenceKind): string { return t(`chat.ref.${kind}` as const) }
export function referenceFromCandidate(c: Candidate): ComposerReference {
  return { id: c.id, kind: c.imagePath ? 'image' : c.category as ReferenceKind, label: c.name, raw: c.insert, payload: c.chip?.text.trim() ?? c.insert, detail: c.description, imagePath: c.imagePath, ...(c.plugin ? { pluginName: c.plugin.name } : {}) }
}
/** 路径写法的引用（文件 / 文件夹 / 网址 / 从文件里选的图）：后边界更严。`img:` 是 `@图片N`，不是路径 */
export function isPathReference(r: Pick<ComposerReference, 'kind' | 'id'>): boolean {
  return r.kind === 'file' || r.kind === 'folder' || r.kind === 'browser' || (r.kind === 'image' && !r.id.startsWith('img:'))
}
/** Rendering only: the editor document and transport retain the original text. 边界规则只有 shared/refTokens.ts 一份，和发送（expandChips）同源 */
export function referenceRanges(text: string, references: readonly ComposerReference[]): { from: number; to: number; reference: ComposerReference }[] {
  return findRefTokens(text, references.map(reference => ({ raw: reference.raw, path: isPathReference(reference), reference })))
    .map(h => ({ from: h.from, to: h.to, reference: h.ref.reference }))
}
/** 输入框里的图片 → 芯片引用：两种界面语言的写法都认（imageRefNames），芯片上写正文里的那个名字 */
export function imageReferences(refs: readonly ImageRef[]): ComposerReference[] {
  return refs.flatMap(r => [...new Set([r.label, ...imageRefNames(r.n)])].map((label): ComposerReference => ({ id: 'img:' + r.id, kind: 'image', label, raw: '@' + label, payload: quotePath(r.path), detail: r.name, imagePath: r.path, imageUrl: r.thumb })))
}
/** 选过的引用（文件 / 技能 / 插件…）哪些还留着。它们只是正文里那串字的「画法」，字在就该画：
 *  以前接上 / 移除一个插件就整份清空，已选的文件芯片变回纯文字（2026-11-24）。
 *  换目录：相对路径不再指同一个文件，路径类去掉；换 CLI：技能的写法随 CLI 变，技能去掉。其余都留 */
export function keepPicked(refs: readonly ComposerReference[], changed: { cwd: boolean; cli: boolean }): ComposerReference[] {
  if (!changed.cwd && !changed.cli) return refs as ComposerReference[]
  return refs.filter(r => !(changed.cwd && isPathReference(r) && r.kind !== 'browser') && !(changed.cli && r.kind === 'skill'))
}
/** 选过的最多记多少条（随草稿进恢复状态） */
export const PICKED_MAX = 40

/** 助理输入框里的对话芯片：按正文里的 `@标签` 现算（芯片以文字为载体——草稿 / 排队 / 撤回 / 重试自带，不用单独保存） */
export function chatReferences(text: string, chats: readonly MentionChat[]): ComposerReference[] {
  const labels = mentionLabelsOf(chats)
  return resolveMentions(text, chats).map((c) => ({ id: 'chat:' + c.nodeId, kind: 'chat' as const, label: labels.get(c.nodeId)!, raw: '@' + labels.get(c.nodeId)!, payload: '@' + labels.get(c.nodeId)!, detail: c.ask || c.projectName || '', path: chatPathOf(c) }))
}

/** 输入框 / 气泡里的机器芯片：和对话芯片一样按正文里的 `@机器名` 现算（芯片以文字为载体，草稿 / 排队 / 撤回 / 重试自带）。
 *  **命中判据只有 shared 的 machineMentions 一份**，和主进程算「这条消息 @ 了哪几台」同源；这里只负责把名字配回机器。
 *  离线 / 已停用的机器照样出芯片（@ 的意思是「AI 可以用这几台」，能不能跑由主进程那一轮决定）；档案读不了的没有显示名，认不出 */
export function machineReferences(text: string, machines: readonly CloudMachineView[]): ComposerReference[] {
  const byName = new Map<string, CloudMachineView>()
  for (const v of machines) if (v.machine && !byName.has(v.machine.name)) byName.set(v.machine.name, v)
  return machineMentions(text, [...byName.keys()]).map((name) => {
    const v = byName.get(name)!
    return { id: 'machine:' + v.id, kind: 'machine' as const, label: name, raw: '@' + name, payload: '@' + name, detail: v.status }
  })
}

/** Bot 对话里的角色芯片：按正文里的 `@角色名` 现算，判据和主进程告诉协调者「点了谁」是同一份（shared/roleMentions.ts） */
export function roleReferences(text: string, roles: readonly AgentRole[]): ComposerReference[] {
  return roleMentions(text, roles).map(({ role, name }) => ({ id: 'role:' + role.id, kind: 'role' as const, label: name, raw: '@' + name, payload: '@' + name, detail: roleText(role, 'desc') || roleText(role, 'when') }))
}
