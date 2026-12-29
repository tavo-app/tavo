// 知识库连接表 v2 的纯逻辑：类型、v1→v2 迁移、新增库校验（零 electron / fs 依赖，fs 由调用方注入）。
//
// 依据：.superpowers/sdd/2026-10-14-知识库连接与Obsidian 的 spec 与计划。
// 存储、读写权限判定、索引都在 src/main/ 里；这里只管「配置长什么样」和「新增的库合不合法」。

export type WikiBaseKind = 'local' | 'obsidian'
export type WikiBasePerm = 'read' | 'write'
export type WikiIndexState = 'none' | 'skeleton' | 'filling' | 'ready' | 'stale'

export interface WikiBase {
  id: string
  name: string
  kind: WikiBaseKind
  path: string
  perm: WikiBasePerm
  strict: boolean
  description: string
  addedAt: number
  indexState: WikiIndexState
}

export interface WikiConfigV2 {
  version: 2
  bases: WikiBase[]
  extra: Record<string, unknown> // 配置里不认识的字段原样带着，写回时不丢
}

export interface WikiFsProbe {
  isDir(p: string): boolean
  real(p: string): string
  /** 文件系统大小写不敏感（macOS / Windows 默认）：路径包含关系忽略大小写比 */
  caseInsensitive?: boolean
}

export type ValidateResult = { ok: true } | { ok: false; reason: 'dupName' | 'nested' | 'notDir' | 'emptyName' | 'badName' | 'nameTooLong' }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 8 位随机 id（小写十六进制）。 */
function newId(): string {
  let s = ''
  for (let i = 0; i < 8; i++) s += Math.floor(Math.random() * 16).toString(16)
  return s
}

/** 旧配置迁出来的库用路径的 FNV-1a 哈希当 id：每次读都一样，first write 之前 update/remove 也能按 id 找到。 */
function legacyId(p: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < p.length; i++) h = Math.imul(h ^ p.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0')
}

/** 目录名；去掉末尾分隔符，兼容 / 与 \。 */
function dirName(p: string): string {
  const parts = p.split(/[\\/]+/).filter(Boolean)
  return parts.length ? parts[parts.length - 1] : p
}

/** 把任意原始配置迁成 v2。v1 形如 { path, ...其他 }：整体变成一个 local/write 库，其余字段进 extra。坏输入给空列表。 */
export function migrateConfig(raw: unknown): WikiConfigV2 {
  if (!isObj(raw)) return { version: 2, bases: [], extra: {} }
  if (raw.version === 2 && Array.isArray(raw.bases)) {
    const { version: _v, bases, ...extra } = raw
    return { version: 2, bases: bases as WikiBase[], extra }
  }
  const { path, ...extra } = raw
  if (typeof path !== 'string' || !path) return { version: 2, bases: [], extra }
  return {
    version: 2,
    bases: [{
      id: legacyId(path), name: dirName(path), kind: 'local', path, perm: 'write', strict: false,
      description: '', addedAt: typeof raw.added === 'number' ? raw.added : 0, indexState: 'none'
    }],
    extra
  }
}

const trimSep = (p: string): string => p.replace(/[\\/]+$/, '')
export const contains = (outer: string, inner: string, ci = false): boolean => {
  const o = ci ? trimSep(outer).toLowerCase() : trimSep(outer), i = ci ? trimSep(inner).toLowerCase() : trimSep(inner)
  return i === o || i.startsWith(o + '/') || i.startsWith(o + '\\')
}

/** 库名规范化：内部空白（含换行、制表）折成单个空格再 trim。名字会拼进「库名:相对路径」和提示词里的一行目录，不能带换行。 */
/** 这个库的总索引（概览）放哪：只有「可写的本地库」放库根 index.md；Obsidian 库与只读本地库放 .eas-index/index.md
 *  （只读库只许写 .eas-index/）。重建骨架、补全后重渲染、wiki_query 读概览**都只认这一个判定**，别各写各的。 */
export function overviewLocation(base: { kind: WikiBaseKind; perm: WikiBasePerm }): 'root' | 'index-dir' {
  return base.kind === 'local' && base.perm === 'write' ? 'root' : 'index-dir'
}

export const normalizeBaseName = (name: string): string => name.replace(/\s+/g, ' ').trim()
/** 库名里不许有冒号（会让「库名:相对路径」有歧义）和控制字符 */
/** 库名最长字符数（按码点） */
export const BASE_NAME_MAX = 80
export const isBadBaseName = (name: string): boolean => /[:：\u0000-\u001f\u007f]/.test(name)

/** 新增库校验：名称非空且不重名、是目录、与已有库不互相包含（按真实路径比）。 */
export function validateNewBase(
  existing: WikiBase[],
  cand: { name: string; path: string; kind: WikiBaseKind },
  fs: WikiFsProbe
): ValidateResult {
  const name = normalizeBaseName(cand.name)
  if (!name) return { ok: false, reason: 'emptyName' }
  if (isBadBaseName(name)) return { ok: false, reason: 'badName' }
  if (Array.from(name).length > BASE_NAME_MAX) return { ok: false, reason: 'nameTooLong' }
  if (!fs.isDir(cand.path)) return { ok: false, reason: 'notDir' }
  if (existing.some((b) => b.name === name)) return { ok: false, reason: 'dupName' }
  const real = fs.real(cand.path)
  const ci = fs.caseInsensitive === true
  if (existing.some((b) => {
    const r = fs.real(b.path)
    return contains(r, real, ci) || contains(real, r, ci)
  })) return { ok: false, reason: 'nested' }
  return { ok: true }
}

// ---------- 补全任务状态（主进程 indexJob 与渲染层共用同一套类型）----------

/** partial = 这一轮跑完了，但还有笔记 / 文件夹没补出来（模型漏掉、读不到、批次失败）；done = 一个都不剩 */
export type JobState = 'idle' | 'running' | 'paused' | 'done' | 'partial' | 'failed'

/** 最近一次批次失败的类别（代码，界面再翻成人话 + 一个有用的按钮）：
 *  notInstalled = 找不到 claude；notLoggedIn = CLI 说没登录 / 鉴权失败；modelUnavailable = 模型别名不认识 / 不可用；
 *  resourceBusy = 本机资源紧张、排队等不到准入；badReply = 回复不是要求的 JSON / 一条有效摘要都没有；other = 其他 */
export type FillErrorCode = 'notInstalled' | 'notLoggedIn' | 'modelUnavailable' | 'resourceBusy' | 'badReply' | 'other'

export interface FillUsage {
  inputTokens: number
  outputTokens: number
  costUsd: number
}

export interface JobStatus {
  state: JobState
  /** 已处理（试过）的笔记 + 文件夹数，含没补出来的 */
  done: number
  total: number
  failedBatches: number
  /** 这一轮停下时盘上仍待补的笔记 + 文件夹数（跑着的时候是开始时的值减去已写入的，仅供参考） */
  pending: number
  /** 本轮（含暂停后继续）实际累计用量，供与报价对照；CLI 没报的部分不计 */
  usage: FillUsage
  /** 最近一次批次失败的类别；没失败过就没有 */
  lastError?: FillErrorCode
  /** 正在排队等资源准入（本机内存 / CPU 紧张时最长等 10 分钟）：这一批的 CLI 还没起来。准入放行那一刻清掉；
   *  界面在「补全中 x/y」后补一句「等资源…」，不然看起来像卡死了 */
  queued?: boolean
  /** state 为 failed 时的原因代码（界面再翻译） */
  reason?: 'tooManyFailures' | 'indexGone' | 'writeFailed'
}

// ---------- 渲染层 IPC 形状（Task 13；渲染层只认这些代码，文案走词典）----------

/** 渲染层看到的连接：WikiBase 全字段（含 path，仅供「在访达中显示 / 悬停提示」；**绝不能**发给模型，模型侧工具只出「库名:相对路径」）
 *  + 盘上状态。 */
export interface WikiBaseView extends WikiBase {
  /** 目录还在不在（被移走 / 卸载时记录保留，界面显示失联） */
  exists: boolean
  /** 笔记数：有 manifest 取 manifest 的篇数；没有就有上限地数一遍 */
  notes: number
  /** 有上限地数时撞到上限 = 约数 */
  notesApprox?: true
  /** 库里已有 .eas-index/（连接前就有，或已建过骨架） */
  hasIndex: boolean
  /** 补全在跑 / 暂停 / 停在部分时的进度 */
  fill?: { done: number; total: number }
  /** 补全任务的当前状态（idle 也给；进度用轮询） */
  indexStatus: JobStatus
}

/** 「索引概览」（标签页下面给非默认库看的）：每个夹里直接有笔记的文件夹 + 篇数 + 一句话简介。只来自库内 manifest，**不含任何绝对路径**。 */
export interface WikiBaseOverviewRow { folder: string; notes: number; summary: string }
export type WikiBaseOverview = { ok: true; rows: WikiBaseOverviewRow[]; more: number } | { ok: false }
export const OVERVIEW_ROWS_MAX = 40

export type WikiAddBaseReason = 'nameTooLong' | 'badArgs' | 'pathNotAllowed' | 'dupName' | 'nested' | 'notDir' | 'emptyName' | 'badName'
export type WikiAddBaseResult = { ok: true; base: WikiBase; hasIndex: boolean } | { ok: false; reason: WikiAddBaseReason }
export type WikiUpdateBaseReason = 'nameTooLong' | 'unknownBase' | 'badArgs' | 'dupName' | 'emptyName' | 'badName'
export type WikiUpdateBaseResult = { ok: true; base: WikiBase } | { ok: false; reason: WikiUpdateBaseReason }
export type WikiRemoveBaseResult = { ok: true } | { ok: false; reason: 'unknownBase' | 'rebuilding' }
export type WikiOpenObsidianResult = { ok: true } | { ok: false; reason: 'unknownBase' | 'notInstalled' | 'notRegistered' | 'failed' }
export type WikiRebuildIndexResult =
  | { ok: true; notes: number; folders: number; skipped: number; indexState: WikiIndexState }
  | { ok: false; reason: 'unknownBase' | 'fillRunning' | 'rebuilding' | 'missing' | 'failed' }

/** 补全报价（indexEstimate）：用户确认后才 indexStart */
export type WikiIndexEstimate =
  | { ok: true; baseId: string; notesToFill: number; foldersToFill: number; estTokens: number; batches: number; overLimit?: boolean; reason?: 'maxNotes' | 'maxTokens' }
  | { ok: false; reason: 'unknownBase' | 'noIndex' }
export type WikiIndexStart =
  | { ok: true }
  | { ok: false; reason: 'unknownBase' | 'notQuoted' | 'overLimit' | 'running' | 'noIndex' | 'rebuilding' | 'cancelled' }
