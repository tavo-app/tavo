// 「这段对话落在哪个项目、哪个画布节点」—— 主进程替从手机发起的那一轮记甘特时要它（agentChat/externalRounds.ts）。
// 渲染层记甘特时这些都从画布状态里拿；主进程只有会话的 cwd 与启动时带的节点 id，所以按磁盘上的 canvas.json / projects.json 查
// （同 executionPlanOwner.ts 的读法与体积上限）。查不到就返回 null —— 不属于任何项目的对话不进甘特，不凭空编一个项目。
import fs from 'node:fs'
import path from 'node:path'
import { projectRootOf } from '../../shared/roleWorktree.ts'

interface FrameRow { id?: unknown; projectId?: unknown; parentId?: unknown; nodes?: { id?: unknown; name?: unknown }[] }
interface ProjectRow { id?: unknown; path?: unknown }

function readSmallJson(file: string): unknown {
  try {
    if (fs.statSync(file).size > 8 * 1024 * 1024) return null
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return path.resolve(p) } }

export function placeOfSession(
  userData: string,
  rec: { cwd: string; agentNodeId?: string; agentLeafId?: string }
): { projectId: string; nodeId?: string; label?: string; leafId?: string } | null {
  const projects = readSmallJson(path.join(userData, 'projects.json'))
  if (!Array.isArray(projects)) return null
  const leaf = rec.agentLeafId ? { leafId: rec.agentLeafId } : {}
  // ① 带着节点 id：在画布上找到它所在的 Frame，往上走到顶层 Frame 拿项目（子 Frame 最多 8 层，同 collect.ts）
  if (rec.agentNodeId) {
    const canvas = readSmallJson(path.join(userData, 'canvas.json')) as { frames?: FrameRow[] } | null
    const frames = Array.isArray(canvas?.frames) ? canvas.frames : []
    const frame = frames.find((f) => Array.isArray(f.nodes) && f.nodes.some((n) => n?.id === rec.agentNodeId))
    if (frame) {
      let top: FrameRow | undefined = frame
      for (let i = 0; i < 8 && top && typeof top.parentId === 'string' && top.parentId; i++) top = frames.find((f) => f.id === top!.parentId)
      const pid = typeof top?.projectId === 'string' ? top.projectId : typeof frame.projectId === 'string' ? frame.projectId : null
      if (pid && (projects as ProjectRow[]).some((p) => p?.id === pid)) {
        const name = frame.nodes!.find((n) => n?.id === rec.agentNodeId)?.name
        return { projectId: pid, nodeId: rec.agentNodeId, ...(typeof name === 'string' && name.trim() ? { label: name.trim() } : {}), ...leaf }
      }
    }
  }
  // ② 没有节点 id（或画布上已经没有它）：按 cwd 认项目（角色工作树归到项目根）
  const root = real(projectRootOf(rec.cwd))
  const hit = (projects as ProjectRow[]).find((p) => typeof p?.path === 'string' && typeof p.id === 'string' && real(p.path) === root)
  return hit ? { projectId: hit.id as string, ...leaf } : null
}
