// 技能库「冲突」页：主进程与渲染层之间的数据形状（2026-12-21）。零依赖，preload 也引它。
import { BUILTIN_AGENT_IDS, type BuiltinAgentId } from './agentIds.ts'
import type { SkillExposureState, SkillInfo } from './types'

/** 描述里加的一句话：往哪个 skill 的末尾加什么 */
export interface ConflictAdd { path: string; text: string }

/** 一对冲突的分工：a / b 是两个 skill 的目录路径 */
export interface ConflictSplit {
  a: string
  b: string
  /** 给用户看的：以后各自负责什么（界面语言） */
  roleA: string
  roleB: string
  /** 真正写进描述的句子；插件自带的那一边不能写，所以可能只有一条 */
  adds: ConflictAdd[]
}

/** 已处理的记录 = 唯一的状态来源；撤销就是去掉那一条，再把当时改过的还回去 */
export type ConflictRecord = { id: string; at: number } & (
  | { t: 'pick'; win: string; lose: string; prev: 'on' | 'off' | null }
  | { t: 'skip'; a: string; b: string }
  | { t: 'ai'; splits: ConflictSplit[]; files: ConflictFileUndo[] }
)
/** 撤销用：改之前 / 之后的 frontmatter 原文（只存头部，不存正文） */
export interface ConflictFileUndo { path: string; before: string; after: string }

export interface ConflictState {
  records: ConflictRecord[]
  /** Claude Code 插件自带的 skill：会参与冲突，但在这里改不了 */
  plugins: SkillInfo[]
}

export type ConflictAction =
  | { t: 'pick'; win: string; lose: string }
  | { t: 'skip'; a: string; b: string }
  | { t: 'ai'; splits: ConflictSplit[] }

export interface ConflictApplyResult {
  ok: boolean
  error?: string
  records: ConflictRecord[]
  exposure: SkillExposureState
  /** 撤销时：这些 skill 的描述后来被改过，找不到当时加的那句，没有动它 */
  kept?: string[]
}

export type ConflictAiCode =
  | 'notInstalled' | 'notLoggedIn' | 'modelUnavailable' | 'resourceBusy' | 'badReply' | 'timeout' | 'cancelled' | 'locked' | 'gone' | 'tooLong' | 'other'
export type ConflictProposeResult = { ok: true; split: ConflictSplit } | { ok: false; code: ConflictAiCode }
export type ConflictChooseResult = { ok: true; path: string | null } | { ok: false; code: ConflictAiCode }

/** 走「无工具的一次性调用」，目前只有内置三家支持 */
export const CONFLICT_AGENTS = BUILTIN_AGENT_IDS
export type ConflictAgent = BuiltinAgentId
