// 「这一轮的产出物」的数据形状（纯类型，零 import）。纯逻辑在 shared/turnOutputOps.ts，事件总线在 renderer/features/agentChat/turnOutputs.ts。
export type OutputKind = 'image' | 'video' | 'audio' | 'model' | 'html' | 'md' | 'file'
export interface TurnOutput {
  /** 绝对路径（AI 放进画板的那个文件） */
  path: string
  title: string
  kind: OutputKind
  /** 当时放进画板的节点（用户关掉 / 重启后会失效，点击时按路径兜底重开） */
  frameId?: string
  nodeId?: string
  at: number
}
