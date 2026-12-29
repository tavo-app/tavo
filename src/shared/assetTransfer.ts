// IPC data only. A renderer never supplies a path to open or a path for the boxes file.
import type { OutputKind } from './turnOutput.ts'
import type { FileChange, FileOp } from './fileDiff.ts'
export const BOX_IDS = ['review', 'reference'] as const
export type BoxId = (typeof BOX_IDS)[number]
export interface AssetScope {
  projectId: string
  historyKey: string
  moduleId: string
}
export interface AssetRef extends AssetScope {
  receipt: string
  seq: number
  expectedFile?: string
}
export interface AssetItem {
  id: string
  title: string
  /** 所在文件夹，相对对话目录；就在根下为空串。只用来显示 */
  where?: string
  /** 在同项目的另一棵工作树里时，那棵树的名字（where 则相对那棵树） */
  tree?: string
  kind: OutputKind
  seq: number | null
  action: 'produced' | 'modified'
  /** 没有任何回执、只是回复前后看目录变化推出来的：右挂收进「可能相关」，默认收起（2026-12-15） */
  maybe?: true
  ref: AssetRef | null
}
export type AssetBoxes = Record<BoxId, AssetItem[]>
export type AssetProblem = 'unavailable' | 'scope' | 'missing' | 'unsupported' | 'storage' | 'full'
export type AssetResult<T> = { ok: true; value: T } | { ok: false; reason: AssetProblem }
export interface AssetUsage { ids:string[]; servers:string[] }
export interface AssetPage {
  items: AssetItem[]
  total: number
  /** total 里有几条是「可能相关」：它们排在最后，前 total - maybe 条是确定的 */
  maybe: number
  /** 记录里有、但磁盘上已经没有的（删除 / 移走）：不列，只计数 */
  gone: number
  /** 还在、但不在这段对话收录范围里的（别的工作树、项目外）：不列、打不开，只计数 */
  outside: number
}
export type PlacedFile = { path: string; kind: OutputKind; canonical: string }

/** Relative display names and user rounds only. An observed write window is not a writer identity. */
export type CodeEvidence = 'confirmed' | 'observed'
export interface CodeRound { round: number; evidence: CodeEvidence; /** 这一轮对它做了什么；没有留下改动内容时没有这三项 */ op?: FileOp; added?: number; removed?: number }
/** path 相对对话目录，是取 DIFF / 打开时的钥匙；在别的工作树里时另给 tree（树名）与 shown（树内路径）用来显示 */
export interface CodeFileRecord { path: string; tree?: string; shown?: string; rounds: CodeRound[] }
/** outside：同样改过、但不在收录范围里的代码文件数 */
export interface CodeLog { latestRound: number; files: CodeFileRecord[]; outside: number }
/** 一个文件在各轮的改动，从新到旧；older = 太早没带上的轮数。只含归档里已有的文字，不是文件副本 */
export interface CodeDiff { rounds: { round: number; changes: FileChange[]; /** 这一轮改得太多次，更早的没带上 */ more: number }[]; older: number }
