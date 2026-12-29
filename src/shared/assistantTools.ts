// 个人助理会话的工作台工具**允许清单**（设计 4.5「允许清单 + 禁止清单两层叠」的允许那一层）。
// 助理会话的工具清单只列这些，其余在主进程调用时也拒（mcpBridge）；禁止清单（main/assistant/bounds.ts）照旧在 CLI 层再摘一道。
// 不在里面的：还没做的 workspace_digest（P3）；wiki_write（助理会话没有写文件权限，设计里的「只 me/」暂不放开）；
// 派活 / 要密钥 / 改画布布局 / 开发工具 / 付费生成 / 删定时任务（禁止清单），以及设计没列的其余工作台工具；
// canvas_open_html / canvas_open_url（助理没有画布节点，找不到所属 Frame，调了只会报错）——
// 2026-10-22 v2（D17A）起由 assistant_save_file 代替：文件在对话里是文件卡、点开弹窗看。
// 改这里要同步设计文档 4.5 / 第 12 节与 assistantTools.test.ts。零依赖：主进程与渲染层都能用。

export const ASSISTANT_ALLOWED_TOOLS: readonly string[] = [
  'memory_recall', 'memory_read', 'memory_note', 'memory_forget',
  'wiki_query', 'wiki_list', 'wiki_read', 'wiki_open',
  'schedule_list', 'schedule_create', 'schedule_update',
  'card_choose', 'card_confirm', 'card_form', 'card_slider', 'card_info', 'card_list',
  'notify', 'set_turn_goal',
  'assistant_save_file', 'assistant_canvas', 'assistant_chat_read', 'assistant_chat_send', 'assistant_usage', 'assistant_open', 'assistant_recall',
  'plugin_list', 'secret_check', 'board_read', 'team_read'
]

const ALLOWED = new Set(ASSISTANT_ALLOWED_TOOLS)

export function assistantAllowsTool(name: string): boolean {
  return ALLOWED.has(name)
}
