// skill 调用统计的数据形状（主进程存盘 / IPC 回给界面 / 界面画表三处共用）。
// 2026-12-07 从 src/main/skillLibrary/usage.ts 挪到 shared（降熵第一波第 6 步）：原来 shared/types.ts 从 main 转出这三个类型，
// 是 shared 反向引用 main 的唯一一处；挪过来以后 shared 不再依赖任何 main 文件。识别、去重、聚合的逻辑仍在 usage.ts。

export interface UsageEntry { n: number; approx: number; last: number }
export type UsageTable = Record<string, UsageEntry>
export interface UsageData { v: 1; since: number; global: UsageTable; projects: Record<string, UsageTable> }

// ── 「一键统计」：最近几次是谁用的（2026-12-21）。从本机对话记录里扫出来，存 userData/skill-usage-who.json。
/** 一次使用：时间、哪个 AI、会话编号、是不是子 agent 用的。**只有这四样**，对话内容 / 路径 / 标题都不进盘 */
export interface SkillUse { at: number; cli: string; sid: string; sub?: true }
/** 某个 skill 在某个项目里：总次数 n（其中 approx 次是近似识别）+ 最近几次（新的在前） */
export interface SkillUseBucket { n: number; approx: number; recent: SkillUse[] }
/** skill 名 → 项目 id（'' = 不属于任何项目）→ 桶 */
export type SkillWhoTable = Record<string, Record<string, SkillUseBucket>>
/** 会话编号 → 这是哪条对话。显示时从应用自己的对话存档现查，不落盘；key 是存档名（按它定位还开着的对话） */
export type SkillWhoChats = Record<string, { title: string; key: string }>
export interface SkillWhoData { scannedAt: number; skills: SkillWhoTable; chats: SkillWhoChats; /** 这次有几个记录文件没读成 */ failed: number }
