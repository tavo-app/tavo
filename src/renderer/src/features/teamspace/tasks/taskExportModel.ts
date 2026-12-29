// 导出工作记录行的纯逻辑（可单测）。

/** 只对房主显示；无任务时导出得到空记录，无害（渲染层没有全量计数，不能靠首页条数判断） */
export const showExportRow = (isHost: boolean): boolean => isHost

/** 只留文件名（不暴露完整路径）；同时认 POSIX 与 Windows 分隔符 */
export const baseName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p
