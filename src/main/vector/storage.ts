// 高级矢量在用户项目里的落盘位置（2026-12-14 发版前定名，之后就是和用户项目的约定，别再改）：
// 全部收在一个 .eas/vector/ 下 —— 稿件 documents/<documentId>/，工作区索引 workspaces/<workspaceId>/workspace.json。
// 开放前叫 .eas/vector-poc/ 与 .eas/vector-workspaces/，只有验收实例写过，所以不做迁移。
export const VECTOR_DOCUMENTS_DIR = ['.eas', 'vector', 'documents'] as const
export const VECTOR_WORKSPACES_DIR = ['.eas', 'vector', 'workspaces'] as const
