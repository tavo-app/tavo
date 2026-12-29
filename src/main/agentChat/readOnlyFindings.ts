// 只读团队成员的交活代存（2026-10-20 协作面板真机验收撞到的缺陷）。
//
// team_spawn 的说明建议调研 / 审查成员套 scout / inspector 角色卡，而这两张卡不许改文件（caps.write === false）；
// 派活约定却要求成员把结论写进 `.plans/<角色>/findings.md`。两条规则打架：照建议派活，成员**一定**交不了活
// （真机：两个 haiku 成员都被拦着写不出文件，主 agent 只好停掉重派）。
//
// 解法：只读不变（CLI 侧照旧拦所有写入），简报改成「结论完整写在最后一条回复里」（features/team/brief.ts readOnly），
// 由**宿主**在这一轮结束时把那段回复存到 findings.md —— 写的是宿主，不是成员，所以没有绕过只读。
// 只存「这一轮最后一段回复」、整份覆盖（它每一轮交的都是当时的完整结论），空回复不写。
//
// **隔离成员同样代存**（2026-11-25，文件名沿用旧的）。会话目录在工作树里的成员（按卡建的独立分支、或小组工作树），
// 原来简报让它自己把结论写到主工作区的绝对路径 —— 真实 Codex 实测写不进去：沙箱只放行它那棵树，`.plans/` 连目录都
// 建不出来，结论只留在最后一条回复里。现在简报对隔离成员也改成「结论写在最后一条回复里」（brief.ts 的 hostSaves），
// 这里把同一份回复存回主工作区：三家 CLI 一个规矩，隔离成员不需要往自己目录外面写任何东西。
// 「是不是隔离」只看会话目录的形状（`<项目根>/.worktrees/…`，同本文件落盘用的 projectRootOf）——
// 这是宿主自己起会话时定的目录，不是成员自报的。

import fs from 'node:fs'
import path from 'node:path'
import { isIsolatedCwd, ownerProjectOf, projectRootOf } from '../../shared/roleWorktree.ts'

export interface ReadOnlyMember {
  owner?: string
  role?: string
  cwd: string
  roleBounds?: { caps?: { write?: boolean } }
  /** 这次会话起的时刻（SessionRecord 上本来就有）：判断「结论文件是不是它这次自己写的」用 */
  startedAt?: number
}

// ── 已登记的项目根：由 session.ts 在模块加载时注入（本文件不引 electron，单测里直接传参）──
// 用它而不是只看路径形状，是因为项目可以开在另一个仓库的 `.worktrees/` 下：只看形状的话，那种项目里没隔离的成员
// 会被当成隔离、结论被写到外层仓库的 `.plans/`（还可能盖掉外层项目同名角色的结论）。回执那边（launchedRoleAccess）用的是同一份清单。
let projectSource: () => readonly string[] = () => []
export function setFindingsProjectSource(fn: () => readonly string[]): void { projectSource = fn }
const projectsNow = (): readonly string[] => { try { return projectSource() } catch { return [] } }

/** 这个成员的结论该落在哪个项目根：包含它的最长那个已登记项目根；对不上任何项目时退回按路径形状（projectRootOf）。
 *  代存、代发交付、交活判定都用它，和简报里写的 `<项目根>/.plans/<角色>/` 是同一个目录 */
export function findingsRootOf(cwd: string, projects: readonly string[] = projectsNow()): string {
  return ownerProjectOf(cwd, projects) ?? projectRootOf(cwd)
}

const HOST_HEAD = /^<!-- (只读成员|隔离成员) [^\n]*-->\n\n/

/** 结论文件「交了多少」：宿主代存时加的那行文件头不算（它自己就有约 90 字节，算进去的话一句「改好了」也过得了
 *  THIN_BYTES 那条「没留下像样产出」的线）。成员自己写的文件按原大小。文件不存在返回 null */
export function findingsBytes(file: string): number | null {
  try {
    const raw = fs.readFileSync(file, 'utf8')
    return Buffer.byteLength(raw.replace(HOST_HEAD, ''))
  } catch {
    return null
  }
}

/**
 * 这一轮算不算「交了结论」：代存 findings.md 与宿主代发交付（session.ts maybeProxyDeliver）共用这一个判据。
 *   · 被打断的不算；
 *   · **摆卡暂停的那一轮不算**（2026-10-21 审查）：`asPausedDone` 去掉了 `interrupted`、改打 `pausedForCard`，只看 interrupted 会漏 ——
 *     原来暂停轮会把 findings.md 整份覆盖成「摆卡前那句话」，`hasDelivered` 随之变真，3 分钟后成员就被当成交完活回收；
 *   · 以向用户提问收尾的（`askedUser`）不算：它在等人回答，那句问话不是结论。
 */
export function teamTurnConcluded(e: { interrupted?: boolean; pausedForCard?: boolean }, askedUser: boolean | undefined): boolean {
  return !e.interrupted && !e.pausedForCard && askedUser !== true
}

/** 返回写到的文件路径；不该写 / 没写成返回 null。
 *  代存两类小组成员：只读的（角色卡不许改文件）与隔离的（会话目录在工作树里）—— 判据必须和简报的 hostSaves 一致：
 *  简报说「宿主替你存」而这里不存，成员就交不了活；简报让它自己写而这里又存，会把它写的那份整份盖掉。 */
export function saveReadOnlyFindings(rec: ReadOnlyMember, text: string | undefined, now = new Date(), projects: readonly string[] = projectsNow()): string | null {
  if (rec.owner !== 'team') return null
  const readOnly = rec.roleBounds?.caps?.write === false
  if (!readOnly && !isIsolatedCwd(rec.cwd, projects)) return null
  if (!rec.role || !/^[a-z0-9-]+$/.test(rec.role)) return null
  const body = text?.trim()
  if (!body) return null
  const file = path.join(findingsRootOf(rec.cwd, projects), '.plans', rec.role, 'findings.md')
  // 能写文件的隔离成员，这次会话里自己把结论写进了这份文件（没有文件沙盒的 CLI 上做得到，最后往往只回一句「已写入」）：
  // 不拿那一句话把它盖掉。判据：文件不是宿主写的（没有宿主的文件头），且是这次会话开始之后才改的。
  // 更早留下的（上一批同名角色的）照常换成这一轮的结论。只读成员写不了文件，不走这条
  if (!readOnly) {
    try {
      const st = fs.statSync(file)
      const own = !HOST_HEAD.test(fs.readFileSync(file, 'utf8'))
      if (own && (rec.startedAt === undefined || st.mtimeMs >= rec.startedAt)) return null
    } catch { /* 文件不存在：照常存 */ }
  }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, `<!-- ${readOnly ? '只读成员' : '隔离成员'} ${rec.role} 的最后一条回复，由 TAVO 代存于 ${now.toISOString()} -->\n\n${body}\n`) // i18n-allow: 写给主 agent 读的文件内容
    return file
  } catch (e) {
    console.error('[team] 成员交活代存失败', e)
    return null
  }
}
