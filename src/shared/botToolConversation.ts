import {isBuiltinAgentId} from './agentIds.ts'
export const supportsBotToolChat=(cli:string):boolean=>isBuiltinAgentId(cli)
import type {ChatView} from './chatReduce.ts'
import type {BotConversationKey} from './botConversation.ts'
/** A locator only. Main resolves project/Bot, cwd, account, resume and permissions. */
export interface BotToolPane {leafId:string;nodeId?:string;frameId?:string}
export interface BotToolPaneQuery {id:string;key:BotConversationKey;pane:BotToolPane}
export function validBotToolPane(pane:unknown):pane is BotToolPane {
  if(!pane||typeof pane!=='object')return false
  const {leafId,nodeId,frameId}=pane as BotToolPane
  const id=(x:unknown)=>typeof x==='string'&&/^[\w-]{1,160}$/.test(x)
  return id(leafId)&&(nodeId===undefined&&frameId===undefined||id(nodeId)&&id(frameId))
}
export interface BotToolSnapshot extends BotConversationKey {
  epoch:string
  revision:number
  sessionId?:string
  mountId?:string
  requestId?:string
  view:ChatView
  /** False for a cold/read-only snapshot or a different window. */
  interactive:boolean
  /** Recent native request IDs, for activity and stop routing. */
  requests:string[]
  /** Only requests whose user anchor is still inside the bounded snapshot. */
  coveredRequests:string[]
  /** 与 coveredRequests 一一对应：那句提问在 view.turns 里的序号 */
  coveredSeqs:number[]
  firstNativeTurn:number
  /** 这段对话在哪改文件（main/projectBot/botWorkspace.ts）：自己的工作树，或项目不是 git 仓库、没有隔离。老对话照旧在主目录，不带 */
  workspace?:BotWorkspaceView
  /** 它此刻干活的目录：对话末尾的文件列表、附件路径按这个目录算 */
  cwd?:string
}
/** 合回主线后的记忆提取（mergeMemory.ts，P3）：running = 在整理；done = 存了几条、几条进待审、几条被闸拦下（当日已满 / 内容不合规）；
 *  failed = 没整理成（不挡合并）；off = 这个 Bot 用的 AI 没有一次性调用，不整理 */
export type BotMergeMemory={state:'running';at:number}|{state:'done';saved:number;pending:number;skipped:number;/** 能写成测试、还没写的规矩（标题），不落档，只给用户看 */tests?:string[]}|{state:'failed';code:string}|{state:'off'}
export type BotWorkspaceView={kind:'tree';branch:string}|{kind:'unisolated'}|{kind:'merged';branch:string;merged:string;mainline:string;cleaned:boolean;memory?:BotMergeMemory}

/** Bot 改动合回主线（main/projectBot/botMerge.ts） */
export interface BotMergeStatus {
  branch: string
  mainline: string
  /** Bot 分支上已提交、主线还没有的提交数 */
  ahead: number
  /** 树里还没提交的改动（合并时会先提交） */
  uncommitted: number
  /** 合进去会改到的文件（已提交的 + 没提交的），最多 50 个 */
  files: string[]
  testCmd: string | null
  /** 现在合不了的原因；没有 = 可以合 */
  blocked?: 'nothing' | 'main-dirty' | 'no-mainline' | 'no-tree'
}

export type BotMergeResult =
  | { ok: true; merged: string; mainline: string; files: number; tests: 'passed' | 'skipped'; cleaned: boolean }
  | { ok: false; reason: 'conflict'; files: string[] }
  | { ok: false; reason: 'tests-failed'; output: string }
  | { ok: false; reason: 'nothing' | 'main-dirty' | 'main-moved' | 'no-mainline' | 'no-tree' | 'reverted' | 'git'; detail?: string }
