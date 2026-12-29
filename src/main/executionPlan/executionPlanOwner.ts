import {botSessionPlanOwner} from '../agentChat/botSession.ts'
import type {BotConversationKey} from '../../shared/botConversation.ts'
import {commandOwner} from '../cloudExecution/evidenceOwner.ts'
import fs from 'node:fs'
import path from 'node:path'
import { projectRootOf } from '../../shared/roleWorktree.ts'

interface OwnerInput { userData: string; cwd: string; sessionId: string; agentNodeId?: string; agentLeafId?: string; bot?:BotConversationKey }
interface ProjectRow { id?: unknown; path?: unknown }
interface CanvasNode { id?: unknown; chatId?: unknown; pane?: Record<string, unknown> }
interface CanvasFrame { id?:unknown; projectId?: unknown; nodes?: CanvasNode[] }

export function savedCommandOrigin(userData:string,nodeId:string,root:string){
 const p=persistedAgentNode(userData,nodeId,root).pane!
 return p.owner||p.role||p.teamAssign||p.scheduleRunId?undefined:commandOwner({...p,agentNodeId:nodeId})
}
function readSmallJson(file: string): unknown {
  if (fs.statSync(file).size > 8 * 1024 * 1024) throw Error('归属资料过大')
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}
function nodeOnCanvas(userData: string, nodeId: string): boolean {
  const canvas = readSmallJson(path.join(userData, 'canvas.json')) as { frames?: CanvasFrame[] }
  if (!Array.isArray(canvas?.frames)) throw Error('归属资料无效')
  return canvas.frames.some(frame => Array.isArray(frame.nodes) && frame.nodes.some(node => node?.id === nodeId))
}
function realRoot(cwd: string): string {
  if (!path.isAbsolute(cwd)) throw Error('项目路径无效')
  return fs.realpathSync(projectRootOf(cwd))
}

/** Resolve a persisted canvas identity; caller-supplied node ID is only a lookup hint. */
export function resolvePlanOwner(input: OwnerInput): { root: string; ownerKey: string } {
  const root = realRoot(input.cwd)
  const bot=input.bot?null:botSessionPlanOwner(input.sessionId)
  // Bot 的会话能跨窗格活着：原来的节点已经关掉时按会话记（会话号是本会话独有的，认不走别人的清单）。节点还在、只是对不上的照旧报错
  const nodeId=bot?(bot.nodeId&&nodeOnCanvas(input.userData,bot.nodeId)?bot.nodeId:undefined):input.agentNodeId
  if (!nodeId) {
    if (!input.agentLeafId || !input.sessionId) throw Error('临时对话缺少会话归属')
    return { root, ownerKey: `session:${input.sessionId}` }
  }
  persistedAgentNode(input.userData, nodeId, root, input.bot??bot?.key)
  return { root, ownerKey: `node:${nodeId}` }
}

/** Renderer card lookup after restart, before a new managed session exists. */
export function resolveNodePlanOwner(userData: string, nodeId: string): { root: string; ownerKey: string } {
  const projects = readSmallJson(path.join(userData, 'projects.json')) as ProjectRow[]
  const canvas = readSmallJson(path.join(userData, 'canvas.json')) as { frames?: CanvasFrame[] }
  if (!Array.isArray(projects) || !Array.isArray(canvas?.frames)) throw Error('归属资料无效')
  const frames = canvas.frames.filter(frame => Array.isArray(frame.nodes) && frame.nodes.some(node => node?.id === nodeId))
  if (frames.length !== 1) throw Error('AI 节点不存在或重复')
  const project = projects.find(row => row.id === frames[0].projectId)
  if (typeof project?.path !== 'string') throw Error('AI 节点项目不存在')
  return resolvePlanOwner({ userData, cwd: project.path, sessionId: 'lookup', agentNodeId: nodeId })
}

// Both consumers resolve the same unique, project-owned node; a start payload cannot vouch for itself.
function persistedAgentNode(userData: string, nodeId: string, root: string, bot?:BotConversationKey): CanvasNode {
  if (!/^[\w-]{1,160}$/.test(nodeId)) throw Error('AI 节点 ID 无效')
  const projects = readSmallJson(path.join(userData, 'projects.json'))
  const canvas = readSmallJson(path.join(userData, 'canvas.json')) as { frames?: CanvasFrame[] }
  if (!Array.isArray(projects) || !Array.isArray(canvas?.frames)) throw Error('归属资料无效')
  const matches = canvas.frames.flatMap(frame => Array.isArray(frame.nodes)
    ? frame.nodes.filter(node => node?.id === nodeId).map(node => ({ frame, node })) : [])
  if (matches.length !== 1) throw Error('AI 节点不存在或重复')
  const { frame, node } = matches[0]
  if(bot){
    if(node.pane?.kind!=='botConversation'||frame.projectId!==bot.projectId||node.pane.projectId!==bot.projectId||node.pane.botId!==bot.botId||node.pane.conversationId!==bot.conversationId)throw Error('Bot 对话归属不匹配')
  }else if (node.pane?.kind !== 'agent') throw Error('目标不是 AI 对话节点')
  const project = (projects as ProjectRow[]).find(row => row?.id === frame.projectId)
  if (!project || typeof project.path !== 'string' || realRoot(project.path) !== root) throw Error('AI 节点项目不匹配')
  return node
}

export function ownsPersonalRoleCanvas(userData: string, cwd: string, nodeId: string, historyKey: string, roleId?: string, resumeId?: string): boolean {
  try {
    const root = realRoot(cwd)
    const node = persistedAgentNode(userData, nodeId, root)
    const pane = node.pane!
    const base = typeof pane.cwd === 'string' && pane.cwd ? pane.cwd : root
    const wt = pane.worktree as {relPath?: unknown} | undefined
    if (wt && (typeof wt.relPath !== 'string' || path.isAbsolute(wt.relPath) || wt.relPath.split(/[\/\\]/).includes('..'))) return false
    const expectedCwd = wt ? path.resolve(base, wt.relPath as string) : base
    if (fs.realpathSync(cwd) !== fs.realpathSync(expectedCwd)) return false
    if ((node.chatId ?? node.id) !== historyKey || pane.owner !== undefined || pane.role !== undefined ||
        pane.scheduleRunId !== undefined || pane.teamAssign !== undefined || pane.initialMessage !== undefined) return false
    // A remounted, signed history needn't have been born on today's canvas node. Never use
    // this exception to accept a fresh draft: the matching archive receipt is still required.
    if (resumeId) return pane.resumeId === resumeId && (pane.roleId === undefined || pane.roleId === roleId)
    return pane.manualRoleChoice === true && !pane.resumeId && pane.roleId === roleId
  } catch { return false }
}


/** A live workbench probe is needed even for a persisted node. Missing on disk is OK only
 * for such a probe (new draft); a different persisted owner or frame can never be shadowed. */
export function botCanvasPlanNode(userData:string,cwd:string,k:BotConversationKey,nodeId:string,frameId:string):string|undefined {
 const file=path.join(userData,'canvas.json')
 if(!fs.existsSync(file))return undefined
 const canvas=readSmallJson(file) as {frames?:CanvasFrame[]}
 if(!Array.isArray(canvas?.frames))throw Error('Invalid Bot canvas')
 const matches=canvas.frames.filter(f=>f.nodes?.some(n=>n.id===nodeId))
 if(!matches.length)return undefined
 if(matches.length!==1||matches[0].id!==frameId)throw Error('Bot canvas frame changed')
 persistedAgentNode(userData,nodeId,realRoot(cwd),k)
 return nodeId
}
